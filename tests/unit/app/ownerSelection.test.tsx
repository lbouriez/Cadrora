// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getAdminEvent } from '../../../src/app/admin/adminEventsApi';
import { i18n } from '../../../src/app/i18n';
import { OwnerSelection } from '../../../src/app/selection/OwnerSelection';
import type { AdminEvent } from '../../../src/shared/schemas/gallery';
import type { SharedSelection } from '../../../src/shared/schemas/selection';

const date = '2030-01-01T12:00:00Z';
const gallery: AdminEvent = {
  id: 'test', slug: 'test', title: 'Test', description: null, service: null,
  startsAt: date, timezone: 'UTC', retentionDays: null, coverPhotoId: null, access: 'protected',
  visibility: 'published', allowDownloads: false, keepOriginals: false, showOnGalleryPage: false,
  showPhotoMetadata: false, retouchSelectionEnabled: true, faceSearchEnabled: false,
  nearbySearchEnabled: false, offlineAt: null, deletingAt: null, revision: 4, storageBytes: 0,
  createdAt: date, updatedAt: date, photoCount: 250,
};
const open: SharedSelection = {
  eventRevision: gallery.revision, revision: 7, version: 0, quota: null, capacity: 200,
  submittedAt: null, reopenedAt: null, photos: [],
};

function Workspace() {
  const event = useQuery({ queryKey: ['admin-event', gallery.id], queryFn: () => getAdminEvent(gallery.id) });
  return event.data ? <OwnerSelection event={event.data} /> : null;
}

function mount(selected: number, board = open) {
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.endsWith('/selection')) {
      if (init?.method === 'PUT') {
        if (typeof init.body !== 'string') throw new Error('Expected a JSON request body');
        writes.push(JSON.parse(init.body) as unknown);
      }
      return Promise.resolve(Response.json(board));
    }
    if (url.endsWith('/galleries/test')) return Promise.resolve(Response.json({ ...gallery, retouchSelectionCount: selected }));
    throw new Error('Unexpected request');
  });
  render(<QueryClientProvider client={new QueryClient()}><Workspace /></QueryClientProvider>);
  return { writes, choose: (count: number) => { selected = count; } };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('setting a retouch quota after open selection', () => {
  it.each([[0, 1, 12], [3, 3, 12], [15, 15, 15]])('accounts for %i existing choices', async (selected, minimum, suggested) => {
    await i18n.changeLanguage('en');
    const { writes } = mount(selected);
    const input = await screen.findByLabelText('Required photo count', {}, { timeout: 5_000 });
    expect(input).toHaveAttribute('min', String(minimum));
    expect(input).toHaveValue(suggested);
    fireEvent.change(input, { target: { value: String(minimum - 1) } });
    expect(input).toBeInvalid();
    fireEvent.click(screen.getByText('Save quota'));
    expect(writes).toEqual([]);
    fireEvent.change(input, { target: { value: String(minimum) } });
    fireEvent.click(screen.getByText('Save quota'));
    await waitFor(() => expect(writes).toEqual([{ action: 'configure', quota: minimum, revision: 7, eventRevision: 4 }]));
  });

  it.each([
    ['fr', 'Actualiser la sélection', /201 photos.*invités.*200 photos ou moins/],
    ['en', 'Refresh selection', /201 photos.*ask them.*200 photos or fewer/],
  ] as const)('guides the owner back under the limit in %s without dropping choices', async (language, refresh, message) => {
    await i18n.changeLanguage(language);
    const { writes, choose } = mount(201);
    const notice = await screen.findByText(message, {}, { timeout: 5_000 });
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent(refresh);
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save quota|Enregistrer le quota/ })).toBeNull();
    choose(200);
    fireEvent.click(screen.getByRole('button', { name: refresh }));
    const input = await screen.findByRole('spinbutton');
    expect(input).toHaveAttribute('min', '200');
    expect(input).toHaveValue(200);
    expect(input).toBeValid();
    expect(screen.queryByRole('status')).toBeNull();
    expect(writes).toEqual([]);
  });

  it('uses the actual list once a quota is set, even if the gallery count is stale', async () => {
    await i18n.changeLanguage('en');
    mount(201, { ...open, quota: 12, photos: [{ id: 'p', filename: 'photo.jpg', note: '', revision: 1 }] });
    expect(await screen.findByRole('spinbutton')).toHaveAttribute('min', '1');
    expect(screen.getByRole('button', { name: 'Return to open selection' })).toBeEnabled();
  });
});
