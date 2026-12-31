import { describe, expect, it } from 'vitest';

import { contactPhoneHref } from '../../../src/shared/contactPhone';

describe('public telephone destinations', () => {
  it.each([
    ['+1 514 555-0142', 'tel:+15145550142'],
    ['514.555.0142', 'tel:5145550142'],
    ['(514) 555-0142', 'tel:5145550142'],
    ['01 23 45 67 89', 'tel:0123456789'],
    ['+33 (0)6 12 34 56 78', 'tel:+33612345678'],
    ['0033(0)6 12 34 56 78', 'tel:+33612345678'],
    ['+39 06 1234 5678', 'tel:+390612345678'],
    ['+1 514 555 0130 poste 34', 'tel:+15145550130;ext=34'],
    ['+1 (514) 555-0130   Ext. 034', 'tel:+15145550130;ext=034'],
    ['+44\u00a0(0)20\u202f1234 5678 x89', 'tel:+442012345678;ext=89'],
    ['+15145550130;ext=87', 'tel:+15145550130;ext=87'],
    ['555-0130 extension 44', 'tel:5550130;ext=44'],
  ])('derives the main number separately from the extension for %s', (label, href) => {
    expect(contactPhoneHref(label)).toBe(href);
  });

  it.each([null, '', 'Téléphone disponible en 2027', '2027', '0000000', '123456', '1234567890123456',
    '++1 514 555 0142', '+0 514 555 0142', '514/555/0142', '514-555-0142 / 514-555-0189',
    '514(0)5550142', '(0)6 12 34 56 78', '514) 555-0142', '514-555-0142 ext.', '514-555-0142 ext. 5 x6',
    '514-555-0142;phone-context=7', '514-555-0142\n34', '514-555-0142,34', '5550130 poste 12a',
  ])('refuses to guess a destination for %s', label => {
    expect(contactPhoneHref(label)).toBeNull();
  });
});
