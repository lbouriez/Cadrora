import { HomeHeroCopySchema } from '../../shared/schemas/site';
import type { HomeHeroCopy } from '../../shared/schemas/site';
import { z } from '../../shared/zod';

/** The old Worker can still read the section fallback in home_hero_copy.
 * Edits save the positions and the buttons in one update, including reorders. */
export function storeIntroduction(value: HomeHeroCopy) {
  const { mobilePhotoAlignment, ...copy } = value;
  const galleryButtons: number[] = [];
  const buttons = copy.buttons.map((button, index) => {
    if (button.href !== '#demo-gallery') return button;
    galleryButtons.push(index);
    return { ...button, href: '#demo' as const };
  });
  return {
    copy: JSON.stringify({ ...copy, buttons }),
    mobile: mobilePhotoAlignment ?? null,
    galleries: JSON.stringify(galleryButtons),
  };
}

const GalleryButtons = z.array(z.number().int().min(0).max(5)).max(6);

export function readIntroduction(row: {
  home_hero_copy: string | null;
  home_hero_mobile_alignment?: string | null;
  home_hero_demo_buttons?: string;
}) {
  if (!row.home_hero_copy) return null;
  const copy = HomeHeroCopySchema.parse(JSON.parse(row.home_hero_copy) as unknown);
  const indexes = GalleryButtons.parse(JSON.parse(row.home_hero_demo_buttons ?? '[]') as unknown);
  return {
    ...copy,
    ...(row.home_hero_mobile_alignment ? { mobilePhotoAlignment: row.home_hero_mobile_alignment } : {}),
    buttons: copy.buttons.map((button, index) => button.href === '#demo' && indexes.includes(index)
      ? { ...button, href: '#demo-gallery' } : button),
  };
}
