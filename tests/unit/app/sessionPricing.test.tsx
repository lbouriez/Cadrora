// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { i18n } from '../../../src/app/i18n';
import { installPublicResources } from '../../../src/app/public/i18n';
import { SessionDetailsModal } from '../../../src/app/public/SessionDetailsModal';
import { ServiceCardSchema, ServiceCopyLanguageSchema } from '../../../src/shared/schemas';
import type { ServiceCopy } from '../../../src/shared/schemas';

beforeAll(() => installPublicResources(i18n));
afterEach(async () => { cleanup(); await i18n.changeLanguage('fr'); });

const legacy = { title: 'Session', shortDescription: 'Short', description: 'Session description', points: [], priceRange: '$250–$650 CAD' };
const tariffs = [
  { id: '1'.repeat(32), name: 'Mini', price: '$250 CAD', summary: 'One hour and 40 photos.' },
  { id: '2'.repeat(32), name: 'Signature', price: '$450 CAD', summary: 'Two hours and 100 photos.' },
];

function show(copy: ServiceCopy['en'], bookingUrl?: string) {
  const card = ServiceCardSchema.parse({ bookingUrl, id: 'family', isBuiltin: true, sortOrder: 0, enabled: true,
    showOnHome: true, imageRevision: null, imageSources: [], copy: { fr: copy, en: copy } });
  render(<MemoryRouter><SessionDetailsModal contactAvailable card={card} onClose={() => {}} /></MemoryRouter>);
}

describe('session pricing', () => {
  it('keeps legacy copy valid, validates tariffs and limits practical information', () => {
    const stored = tariffs.map(({ name, price, summary }) => ({ name, price, summary }));
    expect(ServiceCopyLanguageSchema.safeParse({ ...legacy, tariffs }).success).toBe(false);
    expect(ServiceCopyLanguageSchema.parse(legacy)).toEqual(legacy);
    expect(ServiceCopyLanguageSchema.safeParse({ ...legacy, tariffs: stored, goodToKnow: 'x'.repeat(1000) }).success).toBe(true);
    for (const value of [
      { ...legacy, tariffs: Array.from({ length: 9 }, () => stored[0]) },
      { ...legacy, tariffs: [{ ...stored[0], price: ' ' }] },
      { ...legacy, tariffs: [{ ...stored[0], summary: 'x'.repeat(601) }] },
      { ...legacy, tariffs: [{ ...stored[0], unsupported: true }] },
      { ...legacy, goodToKnow: 'x'.repeat(1001) },
    ]) expect(ServiceCopyLanguageSchema.safeParse(value).success).toBe(false);
  });

  for (const language of ['fr', 'en'] as const) {
    it(`${language}: uses only the configured booking destination and shows its host`, async () => {
      await i18n.changeLanguage(language);
      const destination = 'https://calendar.example.test/family?length=60';
      show(legacy, destination);
      const link = screen.getByRole('link', { name: language === 'fr' ? 'Réserver cette séance' : 'Book this session' });
      expect(link.getAttribute('href')).toBe(destination);
      expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(screen.getByText(/calendar\.example\.test/u)).toBeTruthy();
    });
    it(`${language}: keeps the traditional display and omits empty optional sections`, async () => {
      await i18n.changeLanguage(language);
      show({ ...legacy, tariffs: [], goodToKnow: ' \n ' });
      expect(screen.getByText('$250–$650 CAD', { exact: false })).toBeTruthy();
      expect(screen.queryByRole('list')).toBeNull();
      expect(screen.getAllByRole('link')).toHaveLength(1);
      expect(screen.queryByRole('region', { name: language === 'fr' ? 'Bon à savoir' : 'Good to know' })).toBeNull();
    });
    it(`${language}: renders one package with the owner overview and a contextual action`, async () => {
      await i18n.changeLanguage(language);
      show({ ...legacy, tariffs: tariffs.slice(0, 1) });
      expect(screen.getByText('Mini')).toBeTruthy();
      expect(screen.getByText('$250 CAD')).toBeTruthy();
      expect(screen.getByText('One hour and 40 photos.')).toBeTruthy();
      expect(screen.getByText('$250–$650 CAD', { exact: false })).toBeTruthy();
      expect(screen.getAllByRole('listitem')).toHaveLength(1);
      expect(within(screen.getByRole('listitem')).getByRole('link').getAttribute('href')).toBe(`/${language}/contact?session=family&tariff=${tariffs[0]?.id}`);
      expect(screen.getAllByRole('link').filter(link => link.getAttribute('href') === `/${language}/contact?session=family`)).toHaveLength(1);
    });
    it(`${language}: shows package cards and practical information before inclusions`, async () => {
      await i18n.changeLanguage(language);
      show({ ...legacy, tariffs, points: ['Private gallery'], goodToKnow: '50% deposit.\nTravel included.' });
      const packages = screen.getByRole('region', { name: language === 'fr' ? 'Forfaits' : 'Packages' });
      expect(within(packages).getAllByRole('listitem')).toHaveLength(2);
      within(packages).getAllByRole('link').forEach((link, index) => {
        expect(link.textContent).toBeTruthy();
        expect(link.getAttribute('aria-label')).toBe(`${link.textContent} — ${tariffs[index]?.name}`);
      });
      expect(screen.getByText('$250–$650 CAD', { exact: false })).toBeTruthy();
      const practical = screen.getByRole('region', { name: language === 'fr' ? 'Bon à savoir' : 'Good to know' });
      expect(practical.textContent).toContain('50% deposit.');
      expect(practical.compareDocumentPosition(screen.getByText('Private gallery')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  }
});
