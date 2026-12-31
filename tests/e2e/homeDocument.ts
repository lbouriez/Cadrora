import type { Page } from '@playwright/test';

/**
 * Simulate the documented optional-read timeout. Tests using a delayed API
 * must start with neither a preload nor the initial settings snapshot.
 * home-preload-build.spec.ts exercises the complementary snapshot path.
 */
export async function simulateMissingHomeSnapshot(page: Page) {
  await page.route(/^https?:\/\/[^/]+\/(?:fr\/?|en\/?)?$/u, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<link data-home-photo-preload[^>]*>/gu, '')
      .replace(/<script id="cadrora-initial-site"[^>]*>[\s\S]*?<\/script>/gu, '');
    await route.fulfill({ response, body });
  });
}

/** Preserve the metadata deadline while a fixture deliberately holds the owner API.
 * Start before navigation, then resume when the test releases the API response.
 */
export async function pauseMetadataClock(page: Page) {
  await page.clock.install({ time: 0 });
  // Pause in the future so process startup cannot move the clock backwards.
  await page.clock.pauseAt(60_000);
}
