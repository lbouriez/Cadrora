// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

import { PublishPanel } from '../../../src/app/admin/PublishPanel';
import { publicationResources } from '../../../src/app/admin/publicationResources';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { i18n } from '../../../src/app/i18n';
import type { PublicationSummary } from '../../../src/shared/schemas';

beforeAll(async () => {
  i18n.addResourceBundle('fr', 'translation', adminResourceFragment.fr, true, true);
  await i18n.changeLanguage('fr');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('direct gallery link in the admin publication panel', () => {
  it.each([
    ['fr', 'docs/livraison-privee.md'],
    ['en', 'docs/after-deployment.md'],
  ] as const)('documents the %s withdrawal controls in the order they become available', (language, path) => {
    const guide = readFileSync(path, 'utf8');
    const { availability, target, takeOffline } = publicationResources[language].publication;
    const action = guide.indexOf(takeOffline);
    const option = guide.lastIndexOf(target.offline, action);
    const selector = guide.lastIndexOf(availability, option);
    expect(selector).toBeGreaterThanOrEqual(0);
    expect(option).toBeGreaterThan(selector);
    expect(action).toBeGreaterThan(option);
  });
  it.each(['draft', 'published', 'unlisted', 'offline'] as const)('shows a copyable URL while %s', (state) => {
    const summary: PublicationSummary = {
      eventId: 'gallery-1', totalPhotos: 1, readyPhotos: 1, publishedPhotos: state === 'draft' ? 0 : 1,
      indexingPhotos: 0, publishedAt: state === 'draft' ? null : '2026-09-27T00:00:00.000Z',
      visibility: state === 'offline' ? 'published' : state,
      offlineAt: state === 'offline' ? '2026-09-27T01:00:00.000Z' : null,
    };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
      <PublishPanel eventId="gallery-1" slug="soiree-privee" summary={summary} />
    </MemoryRouter></QueryClientProvider>);

    expect(screen.getByRole('textbox', { name: 'Lien direct de la galerie' }).getAttribute('value'))
      .toBe(`${window.location.origin}/e/soiree-privee`);
    const copy = screen.getByRole('button', { name: 'Copier le lien' });
    const stateText = screen.getByText(publicationResources.fr.publication.shareHint[state]);
    expect(copy).toBeEnabled();
    expect(copy).toHaveAccessibleDescription(stateText.textContent ?? '');
    expect(stateText.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ordinary gallery additions', () => {
  const summary: PublicationSummary = {
    eventId: 'gallery-1', totalPhotos: 2, readyPhotos: 2, publishedPhotos: 1, indexingPhotos: 0,
    publishedAt: '2026-09-27T00:00:00.000Z', visibility: 'unlisted', offlineAt: null, revision: 3,
  };
  it('shows expired availability and keeps withdrawal possible', () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
      <PublishPanel eventId={summary.eventId} slug="test" summary={{ ...summary, accessEndsAt: '2000-01-01T00:00:00Z' }} />
    </MemoryRouter></QueryClientProvider>);
    expect(screen.getByText('Accès expiré')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copier le lien' })).toHaveAccessibleDescription('Inactif · Accès expiré');
    expect(screen.queryByRole('button', { name: 'Publier la nouvelle photo' })).toBeNull();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'published' } });
    expect(screen.getByRole('button', { name: 'Modifier la disponibilité' })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'offline' } });
    expect(screen.getByRole('button', { name: 'Mettre la galerie hors ligne' })).toBeEnabled();
  });
  it.each(['published', 'unlisted'] as const)('publishes only the displayed additions while %s', async visibility => {
    const onChanged = vi.fn();
    const result = { ...summary, visibility, revision: 4, publishedPhotos: 2 };
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
    vi.stubGlobal('fetch', request);
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    client.setQueryData(['admin-events'], []);
    client.setQueryData(['admin-event', summary.eventId], { revision: 3 });
    client.setQueryData(['admin-event', 'other'], { revision: 1 });
    render(<QueryClientProvider client={client}><MemoryRouter>
      <PublishPanel eventId={summary.eventId} slug="test" summary={{ ...summary, visibility }} onChanged={onChanged} />
    </MemoryRouter></QueryClientProvider>);
    expect(screen.getByText('Photos publiées').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Modifier la disponibilité' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Publier la nouvelle photo' }));
    expect(await screen.findByText('2 photos publiées dans cette galerie.')).toBeVisible();
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith('/api/v1/admin/galleries/gallery-1/publication', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ state: visibility, additions: { totalPhotos: 2, publishedPhotos: 1, revision: 3 } }),
    }));
    expect(onChanged).toHaveBeenCalledWith(result);
    expect(client.getQueryState(['admin-events'])?.isInvalidated).toBe(true);
    expect(client.getQueryState(['admin-event', summary.eventId])?.isInvalidated).toBe(true);
    expect(client.getQueryState(['admin-event', 'other'])?.isInvalidated).toBe(false);
  });

  it('refuses incomplete or read-only additions and hides the action for offline galleries', () => {
    const client = new QueryClient();
    const show = (value: PublicationSummary, readOnly: boolean) => (
      <QueryClientProvider client={client}><MemoryRouter>
        <PublishPanel eventId={value.eventId} slug="test" summary={value} readOnly={readOnly} />
      </MemoryRouter></QueryClientProvider>
    );
    const view = render(show({ ...summary, totalPhotos: 3 }, false));
    expect(screen.getByRole('button', { name: 'Publier la nouvelle photo' })).toBeDisabled();
    view.rerender(show({ ...summary, totalPhotos: 3, readyPhotos: 3 }, true));
    expect(screen.getByRole('button', { name: 'Publier les 2 nouvelles photos' })).toBeDisabled();
    view.rerender(show({ ...summary, offlineAt: '2030-03-01T00:00:00.000Z' }, false));
    expect(screen.queryByRole('button', { name: 'Publier la nouvelle photo' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Republier la galerie' })).toBeEnabled();
  });
});
