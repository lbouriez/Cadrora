// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { galleryStart } from '../../../src/app/admin/galleryStart';
import { GalleryAccessWindow } from '../../../src/app/admin/GalleryAccessWindow';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { i18n } from '../../../src/app/i18n';
import { galleryDeadlineLabel } from '../../../src/shared/galleryLifecycle';
import type { Event } from '../../../src/shared/schemas';

const startsAt = '2030-03-09T12:00:00-05:00';
const deadline = Date.parse('2030-03-10T17:00:00Z');
const event: Event = {
  id: 'event-1', title: 'Family', slug: 'family', description: null, service: 'family', startsAt,
  timezone: 'America/Toronto', coverPhotoId: null, visibility: 'unlisted', access: 'protected',
  allowDownloads: false, faceSearchEnabled: false, nearbySearchEnabled: false, keepOriginals: false,
  showPhotoMetadata: false, retouchSelectionEnabled: false, showOnGalleryPage: false, retentionDays: 1,
  offlineAt: null, deletingAt: null, revision: 0, createdAt: startsAt, updatedAt: startsAt,
};

beforeAll(() => {
  for (const language of ['fr', 'en'] as const) {
    i18n.addResourceBundle(language, 'translation', adminResourceFragment[language], true, true);
  }
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('owner access deadline', () => {
  it.each(['fr', 'en'] as const)('shows the exact local time and updates at the cutoff in %s', async (language) => {
    await i18n.changeLanguage(language);
    vi.useFakeTimers();
    vi.setSystemTime(deadline - 1);
    render(<GalleryAccessWindow event={event} />);
    const label = galleryDeadlineLabel(deadline, language, event.timezone);
    expect(screen.getByRole('status').textContent).toContain(label);
    expect(screen.queryByText(i18n.t('admin.events.expiredWarning'))).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText(i18n.t('admin.events.expiredWarning'))).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
    expect(screen.queryByText(i18n.t('admin.events.expiredWarning'))).toBeNull();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('spinbutton')).toHaveProperty('disabled', true);
    expect(screen.queryByRole('status')).toBeNull();
    expect(galleryStart('2030-03-09', event)).toEqual({ startsAt, timezone: event.timezone });
  });

  it('requires a day count when explicitly choosing a deadline', () => {
    render(<GalleryAccessWindow />);
    expect(screen.getByRole('checkbox')).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('spinbutton')).toHaveProperty('required', true);
    expect(screen.getByRole('spinbutton')).toHaveProperty('min', '1');
  });
});
