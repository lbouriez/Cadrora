// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { clearAdminDrafts } from '../../../src/app/admin/useAdminDraft';
import { ServiceCatalogEditor } from '../../../src/app/admin/ServiceCatalogEditor';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { serviceEditorResources } from '../../../src/app/admin/serviceEditorResources';
import { servicePatch } from './servicePatch';
import { i18n } from '../../../src/app/i18n';
import { installPublicResources } from '../../../src/app/public/i18n';
import { AdminServiceCardSchema, ServiceCopyLanguageSchema } from '../../../src/shared/schemas';

beforeAll(() => {
  installPublicResources(i18n);
  for (const language of ['fr', 'en'] as const) {
    i18n.addResourceBundle(language, 'translation', adminResourceFragment[language], true, true);
    i18n.addResourceBundle(language, 'translation', serviceEditorResources[language], true, true);
  }
});
afterEach(async () => { cleanup(); clearAdminDrafts(); vi.unstubAllGlobals(); await i18n.changeLanguage('fr'); });

// These journeys edit the real bilingual form, save, unmount and open it
// again. Keep the longer jsdom budget local to these multi-step checks.
const editorJourneyTimeout = 30_000;

describe('service catalog editor', () => {
  it.each(['fr', 'en'] as const)('adds, translates, saves, reloads and removes pricing packages in %s', async (language) => {
    await i18n.changeLanguage(language);
    let card = AdminServiceCardSchema.parse({ revision: 1, id: 'portrait', isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
      copy: { fr: { title: 'Portraits', shortDescription: 'Court', description: 'Long', points: [], priceRange: '250 $–450 $' },
        en: { title: 'Portraits', shortDescription: 'Short', description: 'Long', points: [], priceRange: '$250–$450' } },
      imageRevision: null, imageSources: [],
    });
    let saves = 0;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/services/portrait' && init?.method === 'PATCH') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as Record<string, unknown>;
        card = servicePatch(card, body);
        saves += 1;
        return Promise.resolve(new Response(JSON.stringify(card)));
      }
      if (url === '/api/v1/admin/services') return Promise.resolve(new Response(JSON.stringify([card])));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    const mount = () => render(<QueryClientProvider client={new QueryClient()}><ServiceCatalogEditor
      enabledLanguages={['fr', 'en']} primaryLanguage={language} readOnly={false} /></QueryClientProvider>);
    const view = mount();
    const summary = await screen.findByText('Portraits', { selector: 'summary' });
    expect(document.querySelector('.admin-service-editor__fields')).toBeNull();
    fireEvent.click(summary);
    expect(document.querySelector('.admin-service-editor__fields')).toBeInTheDocument();
    const label = (key: string, number?: number) => i18n.t(`admin.serviceEditor.${key}`, { number });
    const other = language === 'fr' ? 'en' : 'fr';
    const suffix = language === 'fr' ? 'Français' : 'English';
    const otherName = language === 'fr' ? 'Anglais' : 'French';
    for (const number of [1, 2]) {
      fireEvent.click(screen.getByText(label('addTariff'), { selector: 'button' }));
      // Scope each lookup to the added package to avoid repeatedly computing
      // every translated control's accessible name in the full catalog.
      const group = screen.getByText(label('tariffNumber', number), { selector: 'legend' }).closest('fieldset');
      if (!group) throw new Error('Missing pricing package');
      const fields = within(group);
      for (const field of ['Name', 'Price', 'Summary']) {
        const fieldLabel = label(`tariff${field}`, number);
        const input = fields.getByLabelText(`${fieldLabel} · ${suffix}`);
        expect(input).toHaveRole('textbox');
        fireEvent.change(input, { target: { value: `${language} ${field} ${number}` } });
        fireEvent.click(fields.getByLabelText(new RegExp(i18n.t('admin.settings.translationsFor', { field: fieldLabel }), 'u'),
          { selector: 'button' }));
        const dialog = screen.getByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(otherName),
          { target: { value: `${other} ${field} ${number}` } });
        fireEvent.click(within(dialog).getByText(i18n.t('admin.settings.translationsClose'), { selector: 'button' }));
      }
    }
    fireEvent.change(screen.getByLabelText(`${label('goodToKnow')} · ${suffix}`),
      { target: { value: '  Travel included.  ' } });
    fireEvent.click(screen.getByText(label('save'), { selector: 'button' }));
    await waitFor(() => expect(saves).toBe(1));
    expect(card.copy?.[language].goodToKnow).toBe('Travel included.');
    for (const locale of ['fr', 'en'] as const) expect(card.copy?.[locale].tariffs).toEqual([1, 2].map(number => ({
      name: `${locale} Name ${number}`, price: `${locale} Price ${number}`, summary: `${locale} Summary ${number}`,
    })));
    view.unmount();
    mount();
    fireEvent.click(await screen.findByText('Portraits', { selector: 'summary' }));
    expect(screen.getByLabelText<HTMLInputElement>(`${label('tariffName', 2)} · ${suffix}`).value).toBe(`${language} Name 2`);
    fireEvent.click(screen.getByText(label('moveTariffUp', 2), { selector: 'button' }));
    expect(screen.getByLabelText<HTMLInputElement>(`${label('tariffName', 1)} · ${suffix}`).value).toBe(`${language} Name 2`);
    fireEvent.click(screen.getByText(label('removeTariff', 2), { selector: 'button' }));
    fireEvent.click(screen.getByText(label('save'), { selector: 'button' }));
    await waitFor(() => expect(saves).toBe(2));
    await screen.findByText(label('saved'));
    for (const locale of ['fr', 'en'] as const) expect(card.copy?.[locale].tariffs).toEqual([
      { name: `${locale} Name 2`, price: `${locale} Price 2`, summary: `${locale} Summary 2` },
    ]);
    fireEvent.click(screen.getByText(label('removeTariff', 1), { selector: 'button' }));
    fireEvent.change(screen.getByLabelText(`${label('goodToKnow')} · ${suffix}`), { target: { value: '' } });
    fireEvent.click(screen.getByText(label('save'), { selector: 'button' }));
    await waitFor(() => expect(saves).toBe(3));
    expect(card.copy?.fr.tariffs).toEqual([]);
    expect(card.copy?.en.tariffs).toEqual([]);
    expect(card.copy?.[language].goodToKnow).toBe('');
  }, editorJourneyTimeout);

  it('retains the ID when completing a missing translation from a previous catalog', async () => {
    await i18n.changeLanguage('en');
    const id = 'b'.repeat(32);
    const text = { title: 'Portraits', shortDescription: 'Short', description: 'Long', points: [] };
    let card = AdminServiceCardSchema.parse({ revision: 1, id: 'portrait', isBuiltin: true, sortOrder: 0,
      enabled: true, showOnHome: true, imageRevision: null, imageSources: [], copy: {
        fr: { ...text, tariffs: [{ id, name: 'Mini', price: '200', summary: 'Bref' }] }, en: text,
      },
    });
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH' && typeof init.body === 'string') {
        card = servicePatch(card, JSON.parse(init.body) as unknown);
        return Promise.resolve(Response.json(card));
      }
      return Promise.resolve(Response.json([card]));
    }));
    render(<QueryClientProvider client={new QueryClient()}><ServiceCatalogEditor
      enabledLanguages={['fr', 'en']} primaryLanguage="en" readOnly={false} /></QueryClientProvider>);
    fireEvent.click(await screen.findByText('Portraits', { selector: 'summary' }));
    for (const field of ['Name', 'Price', 'Summary']) {
      const label = i18n.t(`admin.serviceEditor.tariff${field}`, { number: 1 });
      fireEvent.change(screen.getByLabelText(label + ' · English'), { target: { value: field } });
    }
    fireEvent.click(screen.getByText(i18n.t('admin.serviceEditor.save'), { selector: 'button' }));
    await waitFor(() => expect(card.copy?.en.tariffs?.[0]?.id).toBe(id));
  }, editorJourneyTimeout);

  it('accepts the expanded copy limits and rejects content beyond them', () => {
    const copy = { title: 'Birthday', shortDescription: 'Memories', description: 'x'.repeat(1000),
      points: Array.from({ length: 8 }, (_, index) => `Inclusion ${index + 1}`) };
    expect(ServiceCopyLanguageSchema.safeParse(copy).success).toBe(true);
    expect(ServiceCopyLanguageSchema.safeParse({ ...copy, description: 'x'.repeat(1001) }).success).toBe(false);
    expect(ServiceCopyLanguageSchema.safeParse({ ...copy, points: [...copy.points, 'Ninth'] }).success).toBe(false);
  });

  it.each(['fr', 'en'] as const)('edits and reloads eight inclusions and a 1000-character description in %s', async (language) => {
    await i18n.changeLanguage(language);
    let card = AdminServiceCardSchema.parse({ revision: 1, id: 'maternity', isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
      copy: { fr: { title: 'Maternité', shortDescription: 'Court', description: 'Long', points: ['Inclus'] },
        en: { title: 'Maternity', shortDescription: 'Short', description: 'Long', points: ['Included'] } },
      imageRevision: null, imageSources: [],
    });
    let saves = 0;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/services/maternity' && init?.method === 'PATCH') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as Record<string, unknown>;
        card = servicePatch(card, body);
        saves += 1;
        return Promise.resolve(new Response(JSON.stringify(card)));
      }
      if (url === '/api/v1/admin/services') return Promise.resolve(new Response(JSON.stringify([card])));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    const mount = () => render(<QueryClientProvider client={new QueryClient()}><ServiceCatalogEditor
      enabledLanguages={['fr', 'en']} primaryLanguage={language} readOnly={false} /></QueryClientProvider>);
    const view = mount();
    const title = language === 'fr' ? 'Maternité' : 'Maternity';
    const suffix = language === 'fr' ? 'Français' : 'English';
    const descriptionLabel = `${i18n.t('admin.serviceEditor.description')} · ${suffix}`;
    const pointLabel = (number: number) => `${i18n.t('admin.serviceEditor.point', { number })} · ${suffix}`;
    fireEvent.click(await screen.findByText(title, { selector: 'summary' }));
    const description = screen.getByLabelText<HTMLTextAreaElement>(descriptionLabel, { selector: 'textarea' });
    expect(description).toHaveRole('textbox');
    expect(description).toHaveAccessibleName(descriptionLabel);
    expect(description.maxLength).toBe(1000);
    fireEvent.change(description, { target: { value: 'x'.repeat(1000) } });
    const points = Array.from({ length: 8 }, (_, index) => `Inclusion ${index + 1}`);
    const pointField = (number: number) => {
      const name = pointLabel(number);
      const field = screen.getByLabelText<HTMLInputElement>(name, { selector: 'input' });
      expect(field).toHaveRole('textbox');
      expect(field).toHaveAccessibleName(name);
      return field;
    };
    points.forEach((value, index) => fireEvent.change(pointField(index + 1), { target: { value } }));
    expect(screen.queryByLabelText(pointLabel(9), { selector: 'input' })).toBeNull();
    const saveButton = screen.getByText(i18n.t('admin.serviceEditor.save'), { selector: 'button' });
    expect(saveButton).toHaveAccessibleName(i18n.t('admin.serviceEditor.save'));
    fireEvent.click(saveButton);
    await waitFor(() => expect(saves).toBe(1));
    expect(card.copy?.[language]).toMatchObject({ description: 'x'.repeat(1000), points });
    expect(card.copy?.[language === 'fr' ? 'en' : 'fr'].points).toEqual([language === 'fr' ? 'Included' : 'Inclus']);
    view.unmount();
    mount();
    fireEvent.click(await screen.findByText(title, { selector: 'summary' }));
    expect(screen.getByLabelText<HTMLTextAreaElement>(descriptionLabel, { selector: 'textarea' }).value).toBe('x'.repeat(1000));
    points.forEach((value, index) => expect(pointField(index + 1).value).toBe(value));
  }, editorJourneyTimeout);

  it.each(['fr', 'en'] as const)('previews, saves, and reloads the phone override in %s without uploading again', async (language) => {
    await i18n.changeLanguage(language);
    let card = AdminServiceCardSchema.parse({ revision: 1, id: 'maternity', isBuiltin: true, sortOrder: 0, enabled: false, showOnHome: true,
      copy: { fr: { title: 'Maternité', shortDescription: 'Court', description: 'Long', points: [] },
        en: { title: 'Maternity', shortDescription: 'Short', description: 'Long', points: [] } },
      imageRevision: null, imageSources: [],
    });
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '') as Record<string, unknown>;
        writes.push(body);
        card = servicePatch(card, body);
        return Promise.resolve(new Response(JSON.stringify(card)));
      }
      if (url === '/api/v1/admin/services') return Promise.resolve(new Response(JSON.stringify([card])));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    const mount = () => render(<QueryClientProvider client={new QueryClient()}><ServiceCatalogEditor
      enabledLanguages={['fr', 'en']} primaryLanguage={language} readOnly={false} /></QueryClientProvider>);
    const view = mount();
    fireEvent.click(await screen.findByText(language === 'fr' ? 'Maternité' : 'Maternity', { selector: 'summary' }));
    const label = (key: string) => i18n.t(`admin.serviceEditor.${key}`);
    const destination = 'https://booking.example.test/maternity';
    const booking = screen.getByRole('textbox', { name: label('bookingUrl') });
    fireEvent.change(booking, { target: { value: 'http://invalid.example' } });
    expect(booking.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: label('save') }));
    expect(writes).toHaveLength(0);
    fireEvent.change(booking, { target: { value: destination } });
    const desktop = screen.getByLabelText(label('desktopAlignment'));
    const mobile = screen.getByLabelText(label('mobileAlignment'));
    expect((desktop as HTMLSelectElement).value).toBe('center');
    expect((mobile as HTMLSelectElement).value).toBe('');
    fireEvent.change(desktop, { target: { value: 'left' } });
    fireEvent.change(mobile, { target: { value: 'right' } });
    expect(document.querySelector('.admin-service-editor__preview')?.classList.contains('service-photo--left')).toBe(true);
    expect(document.querySelector('.session-story--preview .service-photo')?.classList.contains('service-photo--right')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: label('save') }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ bookingUrl: destination, photoAlignment: 'left', mobilePhotoAlignment: 'right' });
    view.unmount(); mount();
    fireEvent.click(await screen.findByText(language === 'fr' ? 'Maternité' : 'Maternity', { selector: 'summary' }));
    expect(screen.getByLabelText<HTMLSelectElement>(label('desktopAlignment')).value).toBe('left');
    expect(screen.getByLabelText<HTMLSelectElement>(label('mobileAlignment')).value).toBe('right');
    const reloaded = screen.getByRole<HTMLInputElement>('textbox', { name: label('bookingUrl') });
    expect(reloaded.value).toBe(destination);
    fireEvent.change(reloaded, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(label('mobileAlignment')), { target: { value: '' } });
    expect(document.querySelector('.session-story--preview .service-photo')?.classList.contains('service-photo--left')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: label('save') }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({ expectedRevision: 2, bookingUrl: null, mobilePhotoAlignment: null });
    await screen.findByText(label('saved'));
    fireEvent.change(screen.getByLabelText(label('mobileAlignment')), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText(label('focus_x')), { target: { value: '63' } });
    const focus = () => document.querySelector<HTMLElement>('.session-story--preview .service-photo')?.style.getPropertyValue('--phone-focus');
    expect(focus()).toBe('63% 50%');
    expect(document.querySelector<HTMLElement>('.admin-service-editor__preview')?.style.getPropertyValue('--phone-focus')).toBe('');
    fireEvent.click(screen.getByRole('button', { name: label('save') }));
    await screen.findByText(label('saved'));
    expect(writes[2]).toEqual({ expectedRevision: 3, mobilePhotoFocus: { x: 63, y: 50 } });
    fireEvent.change(screen.getByLabelText(label('focus_y')), { target: { value: '51' } });
    fireEvent.click(screen.getByRole('button', { name: label('save') }));
    await screen.findByText(label('saved'));
    expect(writes[3]).toEqual({ expectedRevision: 4, mobilePhotoFocus: { x: 63, y: 51 } });
    expect(card).toMatchObject({ copy: { fr: { title: 'Maternité' }, en: { title: 'Maternity' } }, photoAlignment: 'left' });
  }, editorJourneyTimeout);

  it('saves the new bilingual duration, pricing, and detail fields with an existing service', async () => {
    const card = AdminServiceCardSchema.parse({
      revision: 1, id: 'wedding', isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
      copy: {
        fr: { title: 'Mariages personnalisés', shortDescription: 'Court', description: 'Long', points: [],
          duration: '6 heures', priceRange: '2 000 $ à 3 000 $', details: 'Rencontre incluse.' },
        en: { title: 'Custom weddings', shortDescription: 'Short', description: 'Long', points: [],
          duration: '6 hours', priceRange: '$2,000 to $3,000', details: 'Consultation included.' },
      }, imageRevision: null, imageSources: [],
    });
    let savedBody: unknown;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/services/wedding' && init?.method === 'PATCH') {
        savedBody = JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown;
        return Promise.resolve(new Response(JSON.stringify(card)));
      }
      if (url === '/api/v1/admin/services') return Promise.resolve(new Response(JSON.stringify([card])));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><ServiceCatalogEditor enabledLanguages={['fr', 'en']}
      primaryLanguage="fr" readOnly={false} /></QueryClientProvider>);

    fireEvent.click(await screen.findByText('Mariages personnalisés', { selector: 'summary' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Durée de la séance (facultatif) · Français' }),
      { target: { value: '8 heures' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la séance' }));
    await waitFor(() => expect(savedBody).toBeDefined());
    expect(savedBody).toEqual({ expectedRevision: 1, copy: { fr: { duration: '8 heures' } } });
    expect(servicePatch(card, savedBody).copy).toMatchObject({
      fr: { duration: '8 heures', priceRange: '2 000 $ à 3 000 $', details: 'Rencontre incluse.' }, en: card.copy?.en,
    });
  });

  it('restores a built-in service’s example text and photo together', async () => {
    let card = AdminServiceCardSchema.parse({
      revision: 1, id: 'wedding', isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
      copy: { fr: { title: 'Mariages personnalisés', shortDescription: 'Court', description: 'Long', points: [] },
        en: { title: 'Custom weddings', shortDescription: 'Short', description: 'Long', points: [] } },
      imageRevision: 3,
      imageSources: [{ url: '/service-media/wedding/3/preview', width: 320, height: 213 }],
    });
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/services/wedding/reset' && init?.method === 'POST') {
        card = AdminServiceCardSchema.parse({ ...card, copy: null, imageRevision: null, imageSources: [] });
        return Promise.resolve(new Response(JSON.stringify(card)));
      }
      if (url === '/api/v1/admin/services') return Promise.resolve(new Response(JSON.stringify([card])));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><ServiceCatalogEditor enabledLanguages={['fr', 'en']}
      primaryLanguage="fr" readOnly={false} /></QueryClientProvider>);

    const summary = await screen.findByText('Mariages personnalisés', { selector: 'summary' });
    fireEvent.click(summary);
    expect(document.querySelector('.admin-service-editor__preview img')?.getAttribute('src'))
      .toBe('/service-media/wedding/3/preview');
    fireEvent.click(screen.getByRole('button', { name: 'Rétablir l’exemple' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/admin/services/wedding/reset',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ expectedRevision: 1 }) })));
    await waitFor(() => expect(document.querySelector('.admin-service-editor__preview img')?.getAttribute('src'))
      .toMatch(/^\/brand\//u));
    expect(screen.getByRole('textbox', { name: 'Titre · Français' }).getAttribute('value')).not.toBe('Mariages personnalisés');
  });
});
