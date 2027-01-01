// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { clearAdminDrafts } from '../../../src/app/admin/useAdminDraft';
import { AdminSiteSettingsPage } from '../../../src/app/admin/AdminSiteSettingsPage';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { i18n } from '../../../src/app/i18n';
import { installPublicResources } from '../../../src/app/public/i18n';

const settings = {
  analyticsMeasurementId: null, contactAddress: null, contactEmail: null, contactPhone: null,
  defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'], enabledServices: ['wedding'],
  constructionNoticeEnabled: false,
  homeGalleries: { enabled: true, limit: 6 },
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  quotaCeilings: { faceLimit: 39000, storageLimitBytes: 9900000000 },
  quotas: { faceLimit: 39000, storageLimitBytes: 9900000000 },
  usage: { faces: 0, storageBytes: 0 },
  serviceArea: null, siteName: 'Atelier Giulia',
  siteCopy: {
    fr: { description: 'Portraits et célébrations.', footerTagline: 'Des images pleines de vie.' },
    en: { description: 'Portraits and celebrations.', footerTagline: 'Photography with feeling.' },
  },
  themeMode: 'both', updatedAt: '2026-09-26T00:00:00.000Z',
};

beforeAll(() => {
  installPublicResources(i18n);
  for (const language of ['fr', 'en'] as const) {
    i18n.addResourceBundle(language, 'translation', adminResourceFragment[language], true, true);
  }
});

afterEach(async () => { cleanup(); clearAdminDrafts(); vi.unstubAllGlobals(); await i18n.changeLanguage('fr'); });

function submitSettings(language: 'fr' | 'en' = 'fr') {
  const label = language === 'fr' ? 'Enregistrer les réglages publics' : 'Save public settings';
  fireEvent.click(screen.getByText(label, { selector: 'button[type="submit"]' }));
}

describe('admin site copy', () => {
  it.each(['fr', 'en'] as const)('groups the three page switches and saves About availability in %s', async (language) => {
    await i18n.changeLanguage(language);
    let saved: Record<string, unknown> | null = null;
    vi.stubGlobal('fetch', vi.fn((_url: string, options?: RequestInit) => {
      if (options?.method === 'PATCH' && typeof options.body === 'string') saved = JSON.parse(options.body) as Record<string, unknown>;
      return Promise.resolve(Response.json(settings));
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);
    const group = await screen.findByRole('group', { name: language === 'fr' ? 'Pages publiques' : 'Public pages' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(3);
    const about = within(group).getByRole('checkbox', { name: language === 'fr' ? 'Afficher À propos sur le site public' : 'Show About on the public site' });
    expect(about).toHaveProperty('checked', true);
    fireEvent.click(about);
    // Simulate an unfinished home action and an invalid session booking link.
    const form = about.closest('form')!;
    const independent = document.createElement('div');
    independent.className = 'admin-service-editor';
    const unfinished = document.createElement('input');
    unfinished.required = true;
    independent.append(unfinished);
    form.append(independent);
    const catalog = document.createElement('div');
    catalog.className = 'admin-service-catalog';
    const booking = document.createElement('input');
    booking.type = 'url';
    booking.value = 'unfinished';
    catalog.append(booking);
    form.append(catalog);
    expect(form.checkValidity()).toBe(false);
    submitSettings(language);
    await waitFor(() => expect(saved).toMatchObject({ aboutEnabled: false, sessionsPageEnabled: true, galleryDirectoryEnabled: true }));
  });

  it.each(['fr', 'en'] as const)('explains a phone label without a dialable number in %s', async language => {
    await i18n.changeLanguage(language);
    const contactPhone = 'Téléphone disponible en 2027';
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ ...settings, contactPhone }))));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);
    const phone = await screen.findByDisplayValue(contactPhone);
    expect(phone).toHaveAccessibleDescription(language === 'fr' ? /sans lien/u : /text only/u);
    fireEvent.change(phone, { target: { value: '+33 (0)6 12 34 56 78' } });
    expect(phone).toHaveAccessibleDescription(language === 'fr' ? /poste 34/u : /ext\. 34/u);
  });

  it('shows a prominent alert when an accessible public gallery blocks hiding Galleries', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, options?: RequestInit) => Promise.resolve(new Response(
      options?.method === 'PATCH'
        ? JSON.stringify({ code: 'PUBLIC_GALLERIES_REMAIN', message: 'errors.publicGalleriesRemain', requestId: 'test-request' })
        : JSON.stringify(settings),
      { status: options?.method === 'PATCH' ? 409 : 200 },
    ))));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);

    const directory = await screen.findByLabelText('Afficher Galeries sur le site public', { selector: 'input[type="checkbox"]' });
    fireEvent.click(directory);
    submitSettings();

    const alert = await screen.findByText(/Les réglages n’ont pas été enregistrés/);
    expect(alert.className).toContain('admin-settings-alert');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('hors ligne ou protégez-les par mot de passe');
    expect(screen.queryByRole('status', { name: /enregistrés/i })).toBeNull();
  });

  it('edits both fields through one primary input and saves their translations in one PATCH', async () => {
    let saved: Record<string, unknown> | null = null;
    let patchCount = 0;
    const fetchMock = vi.fn((_url: string, options?: RequestInit) => {
      if (options?.method === 'PATCH' && typeof options.body === 'string') {
        patchCount += 1;
        saved = JSON.parse(options.body) as Record<string, unknown>;
      }
      return Promise.resolve(new Response(JSON.stringify(settings), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);

    const name = await screen.findByLabelText('Nom du studio ou du site', { selector: 'input, textarea' });
    const requestsBeforeEditing = fetchMock.mock.calls.length;
    expect(screen.getByLabelText('Description du site · Français', { selector: 'input, textarea' })).toHaveProperty('value', 'Portraits et célébrations.');
    expect(screen.getByLabelText('Texte après le nom du site · Français', { selector: 'input, textarea' })).toHaveProperty('value', 'Des images pleines de vie.');
    expect(screen.queryByLabelText('Description du site · Anglais', { selector: 'input, textarea' })).toBeNull();
    expect(Array.from(document.querySelectorAll('fieldset.admin-settings-section')).at(-1)?.id).toBe('admin-settings-footer');
    expect(screen.queryByLabelText('Titre principal · Français', { selector: 'input, textarea' })).toBeNull();

    fireEvent.change(name, { target: { value: 'Studio Boréal' } });
    fireEvent.click(screen.getByLabelText('Afficher un avis « site en préparation »', { selector: 'input[type="checkbox"]' }));
    fireEvent.click(screen.getByLabelText('Traductions : Description du site', { selector: 'button' }));
    let dialog = screen.getByRole('dialog', { name: 'Traductions : Description du site' });
    expect(within(dialog).getByRole('textbox', { name: 'Français' })).toHaveProperty('value', 'Portraits et célébrations.');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Anglais' }), { target: { value: 'Portraits and memories.' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fermer les traductions' }).at(-1)!);

    fireEvent.change(screen.getByLabelText('Texte après le nom du site · Français', { selector: 'input, textarea' }), { target: { value: 'Nos souvenirs.' } });
    fireEvent.click(screen.getByLabelText('Traductions : Texte après le nom du site', { selector: 'button' }));
    dialog = screen.getByRole('dialog', { name: 'Traductions : Texte après le nom du site' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Anglais' }), { target: { value: 'Stories to remember.' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fermer les traductions' }).at(-1)!);

    expect(patchCount).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(requestsBeforeEditing);
    submitSettings();
    await waitFor(() => expect(saved).not.toBeNull());
    expect(patchCount).toBe(1);
    expect(saved).not.toHaveProperty('contactCopy');
    expect(saved).toMatchObject({
      siteName: 'Studio Boréal',
      constructionNoticeEnabled: true,
      siteCopy: { fr: { description: 'Portraits et célébrations.', footerTagline: 'Nos souvenirs.' }, en: { description: 'Portraits and memories.', footerTagline: 'Stories to remember.' } },
    });
  }, 15_000);

  it.each(['fr', 'en'] as const)('keeps migrated contact fields editable in %s without replacing the other translation', async language => {
    await i18n.changeLanguage(language);
    const contactCopy = {
      fr: { notice: 'Dates à confirmer', introduction: 'Vérifier les déplacements', emailAction: 'Écrire au studio' },
      en: { notice: 'Dates on request', introduction: 'Check travel arrangements', emailAction: 'Email the studio' },
    };
    const next = language === 'fr'
      ? { notice: '', introduction: 'Précisez la date', emailAction: 'Demander une date' }
      : { notice: '', introduction: 'Include your date', emailAction: 'Ask about a date' };
    const submitted: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, options?: RequestInit) => {
      const body = options?.body;
      const patch = options?.method === 'PATCH' && typeof body === 'string';
      if (patch) submitted.push(JSON.parse(body) as unknown);
      return Promise.resolve(Response.json({ ...settings, contactEmail: 'hello@example.test',
        contactCopy: patch ? { ...contactCopy, [language]: next } : contactCopy }));
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);
    for (const field of ['notice', 'introduction', 'emailAction'] as const) {
      const input = await screen.findByDisplayValue(contactCopy[language][field]);
      fireEvent.change(input, { target: { value: next[field] } });
    }
    expect(submitted).toHaveLength(0);
    submitSettings(language);
    await waitFor(() => expect(submitted).toEqual([
      expect.objectContaining({ contactCopy: { ...contactCopy, [language]: next } }),
    ]));
    expect(await screen.findByDisplayValue(next.emailAction)).toBeTruthy();
  });

  it('flags missing enabled translations and clears the warning as soon as they are filled', async () => {
    let saved: Record<string, unknown> | null = null;
    vi.stubGlobal('fetch', vi.fn((_url: string, options?: RequestInit) => {
      if (options?.method === 'PATCH' && typeof options.body === 'string') saved = JSON.parse(options.body) as Record<string, unknown>;
      return Promise.resolve(new Response(JSON.stringify({
        ...settings,
        siteCopy: { fr: settings.siteCopy.fr, en: { footerTagline: '' } },
      }), { status: 200 }));
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);

    await screen.findByLabelText('Description du site · Français', { selector: 'input, textarea' });
    const trigger = screen.getByLabelText('Traductions : Description du site · 1 traduction manquante', { selector: 'button' });
    expect(within(trigger).getByText('1')).not.toBeNull();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Traductions : Description du site' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Anglais' }), { target: { value: 'New English description.' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fermer les traductions' }).at(-1)!);
    expect(screen.getByLabelText('Traductions : Description du site', { selector: 'button' })).not.toBeNull();
    submitSettings();
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved).toMatchObject({ siteCopy: { en: { description: 'New English description.' } } });
  });

  it('shows the admin language as the primary field without duplicating both languages on the page', async () => {
    await i18n.changeLanguage('en');
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(settings), { status: 200 }))));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><AdminSiteSettingsPage /></MemoryRouter></QueryClientProvider>);

    expect(await screen.findByLabelText('Website description · English', { selector: 'input, textarea' })).toHaveProperty('value', 'Portraits and celebrations.');
    expect(screen.queryByLabelText('Website description · French', { selector: 'input, textarea' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Translations: Website description', { selector: 'button' }));
    const dialog = screen.getByRole('dialog', { name: 'Translations: Website description' });
    expect(within(dialog).getByRole('textbox', { name: 'French' })).toHaveProperty('value', 'Portraits et célébrations.');
  });
});

describe('public settings draft', () => {
  it.each(['independent', 'local', 'remote'])('rechecks a cached return and saves the %s version only after reconciliation', async choice => {
    const server = { ...settings, contactEmail: 'start@example.org', contactPhone: '', aboutEnabled: true };
    const writes: unknown[] = [];
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/services')) return Promise.resolve(Response.json([]));
      if (options?.method === 'PATCH' && typeof options.body === 'string') {
        const payload = JSON.parse(options.body) as Record<string, unknown>;
        writes.push(payload);
        if (payload.expectedUpdatedAt !== server.updatedAt) return Promise.resolve(Response.json({
          code: 'CATALOG_REVISION_CONFLICT', message: 'errors.invalidRequest', requestId: 'conflict',
        }, { status: 409 }));
        Object.assign(server, payload);
      } else reads++;
      return Promise.resolve(Response.json(server));
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    const mount = () => render(<QueryClientProvider client={client}>
      <MemoryRouter><AdminSiteSettingsPage /></MemoryRouter>
    </QueryClientProvider>);
    const first = mount();
    fireEvent.change(await screen.findByDisplayValue('start@example.org'), { target: { value: 'draft@example.org' } });
    fireEvent.change(document.querySelector('input[name=serviceArea]')!, { target: { value: 'Montréal' } });
    first.unmount();
    server.updatedAt = '2026-09-26T00:00:00.001Z';
    server.contactPhone = '+1 555 123 4567';
    server.aboutEnabled = false;
    if (choice !== 'independent') server.contactEmail = 'remote@example.org';
    mount();
    expect(await screen.findByDisplayValue('draft@example.org')).toBeVisible();
    expect(reads).toBe(1);
    submitSettings();
    if (choice !== 'independent') {
      const conflict = await screen.findByText(/Ces réglages ont été modifiés ailleurs/);
      expect(conflict).toHaveTextContent('Adresse courriel');
      expect(conflict).toHaveFocus();
      const button = screen.getByText(i18n.t(choice === 'local' ? 'admin.events.keepDraft' : 'admin.events.acceptRemote'));
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      expect(screen.getByDisplayValue(choice === 'local' ? 'draft@example.org' : 'remote@example.org')).toBeVisible();
      expect(writes).toHaveLength(1);
      submitSettings();
    }
    await screen.findByText(i18n.t('admin.settings.saved'));
    expect(reads).toBe(2);
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ expectedUpdatedAt: settings.updatedAt });
    expect(writes[1]).toMatchObject({
      expectedUpdatedAt: '2026-09-26T00:00:00.001Z', aboutEnabled: false, serviceArea: 'Montréal',
      contactPhone: '+1 555 123 4567', contactEmail: choice === 'remote' ? 'remote@example.org' : 'draft@example.org',
    });
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it.each(['fr', 'en'] as const)('retains the edited %s fields on navigation and merges untouched contact data on a fresh read', async language => {
    await i18n.changeLanguage(language);
    const contactCopy = {
      fr: { introduction: 'Avant', notice: 'Avis', emailAction: 'Écrire' },
      en: { introduction: 'Before', notice: 'Notice', emailAction: 'Write' },
    };
    const server = { ...settings, contactCopy, contactPhone: '', contactEmail: '' };
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/services')) return Promise.resolve(Response.json([]));
      if (options?.method === 'PATCH' && typeof options.body === 'string') {
        const next: unknown = JSON.parse(options.body);
        writes.push(next);
        Object.assign(server, next);
      }
      return Promise.resolve(Response.json(server));
    }));
    const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><AdminSiteSettingsPage /></MemoryRouter>
    </QueryClientProvider>);
    const first = mount();
    await screen.findByDisplayValue('Atelier Giulia', {}, { timeout: 5000 });
    const contact = document.querySelector('#admin-settings-contact textarea')!;
    fireEvent.change(contact, { target: { value: 'Updated' } });
    fireEvent.change(document.querySelector('input[name=contactEmail]')!, { target: { value: 'draft@example.org' } });
    fireEvent.change(document.querySelector('input[name=serviceArea]')!, { target: { value: 'Montréal' } });
    first.unmount();
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    server.contactPhone = '+1 555 123 4567';
    const other = language === 'fr' ? 'en' : 'fr';
    server.contactCopy[other].notice = 'Edited elsewhere';
    mount();
    await screen.findByDisplayValue('draft@example.org', {}, { timeout: 5000 });
    expect(screen.getByDisplayValue('Montréal')).toBeVisible();
    expect(screen.getByDisplayValue('Updated')).toBeVisible();
    expect(screen.getByDisplayValue(server.contactPhone)).toBeVisible();
    submitSettings(language);
    await screen.findByText(i18n.t('admin.settings.saved'), {}, { timeout: 5000 });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      contactPhone: server.contactPhone, contactEmail: 'draft@example.org', serviceArea: 'Montréal',
      contactCopy: { [other]: { notice: 'Edited elsewhere' }, [language]: { introduction: 'Updated' } },
    });
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  }, 15_000);
});
