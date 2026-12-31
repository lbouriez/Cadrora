import { assertNoHorizontalOverflow, expect, NOW, protectedEvent, test } from './fixtures';
import { navigate, owner } from './adminSettings';

for (const language of ['fr', 'en'] as const) {
  test('A new draft leads directly to import, review and cover choice in ' + language, async ({ page }, info) => {
    test.skip(process.env.CADRORA_SITE !== 'studio');
    test.slow();
    const mobile = info.project.name === 'mobile-chromium';
    const listedAfterCreation = language === 'fr';
    if (mobile) await page.setViewportSize({ width: 320, height: 568 });
    await owner(page, language);
    const gallery = { ...protectedEvent, visibility: 'draft', title: 'Autumn', showOnGalleryPage: false,
      deletingAt: null, keepOriginals: false, faceSearchEnabled: false, nearbySearchEnabled: false,
      coverPhotoId: null, retentionDays: null, startsAt: '2020-01-01T12:00:00.000Z', storageBytes: 0, photoCount: 0 };
    const batch = { id: '', eventId: gallery.id, state: 'processing', totalPhotos: 3, completedPhotos: 0, createdAt: NOW, updatedAt: NOW };
    const photos = ['1.png', '2.png', '3.png'].map((filename, index) => ({
      id: 'photo-' + index, filename, thumbnailUrl: '/api/v1/admin/galleries/' + gallery.id + '/cover-photos/photo-' + index,
    }));
    const moreRecent = { ...gallery, id: 'newer', title: 'Winter', slug: 'winter', startsAt: NOW };
    let creations = 0;
    let coverPhotoId: string | null = null;
    await page.route('**/api/v1/admin/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const parts = path.split('/');
      let body: unknown;
      if (path.endsWith('/galleries') && request.method() === 'POST') { body = gallery; creations++; }
      else if (path.endsWith('/galleries') && creations) {
        body = { events: [listedAfterCreation ? gallery : moreRecent], nextCursor: null };
      } else if (path.endsWith('/galleries/' + gallery.id)) {
        if (request.method() === 'PATCH') coverPhotoId = (request.postDataJSON() as { coverPhotoId: string }).coverPhotoId;
        body = { ...gallery, coverPhotoId };
      }
      else if (path.endsWith('/publication')) body = {
        eventId: gallery.id, indexingPhotos: 0, offlineAt: null, publishedAt: null, publishedPhotos: 0,
        readyPhotos: batch.completedPhotos, totalPhotos: batch.completedPhotos, visibility: gallery.visibility,
      };
      else if (path.endsWith('/import-recovery')) body = { photos: [], batches: [] };
      else if (path.endsWith('/photo-duplicates')) body = { existingHashes: [] };
      else if (path.endsWith('/imports')) {
        batch.id = (request.postDataJSON() as { id: string }).id;
        body = { import: batch };
      } else if (path.endsWith('/photos')) {
        const items = (request.postDataJSON() as { photos: { id: string }[] }).photos;
        body = { import: batch, photoIds: items.map(item => item.id) };
      } else if (path.includes('/variants/')) {
        const headers = request.headers();
        body = { variant: { photoId: parts.at(-3), variant: parts.at(-1), storageKey: 'test',
          contentType: headers['content-type'], byteSize: Number(headers['x-cadrora-byte-size']), height: 96, width: 128,
          checksumSha256: headers['x-cadrora-checksum-sha256'], createdAt: NOW } };
      } else if (path.endsWith('/finalize')) {
        batch.completedPhotos++;
        gallery.photoCount++;
        body = { import: batch, photo: { id: parts.at(-2), eventId: gallery.id, importId: batch.id,
          filename: 'test.png', contentType: 'image/png', width: 128, height: 96, capturedAt: null, momentId: null,
          sortKey: '1', revision: 1, state: 'variants_ready', faceState: 'disabled', createdAt: NOW, updatedAt: NOW } };
      } else if (path.endsWith('/cover-photos')) body = { photos, nextOffset: null };
      else if (path.includes('/cover-photos/')) return route.fulfill({
        contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#739b92"/><circle cx="180" cy="80" r="45" fill="#f3ce92"/></svg>',
      });
      else if (path.endsWith('/originals')) body = { count: 0, bytes: 0, activeImports: 0, cleanupState: 'idle' };
      else return route.fallback();
      await route.fulfill({ json: body });
    });
    await navigate(page, '/admin/galleries');
    const form = page.locator('form.admin-event-form');
    const title = form.locator('input[name=title]');
    await expect(page.locator('.admin-events__list > p')).toBeVisible();
    await expect(title).toBeInViewport({ ratio: 1 });
    await assertNoHorizontalOverflow(page);
    for (const item of await page.locator('.admin-shell__nav-link').all()) {
      await expect(item).toBeInViewport({ ratio: 1 });
      expect((await item.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: info.outputPath('entry.png') });
    if (mobile && listedAfterCreation) await page.setViewportSize({ width: 390, height: 844 });
    await title.fill(gallery.title);
    await form.locator('input[name=startsAt]').fill('2020-01-01');
    await form.locator('input[name=password]').fill('local-example');
    await form.locator('input[name=allowDownloads]').check();
    await form.locator('button[type=submit]').click();
    const confirmation = page.locator('.admin-draft-created');
    await expect(confirmation).toBeFocused();
    await expect(confirmation).toContainText(gallery.title);
    await expect(page.locator('.admin-event-row')).toContainText(listedAfterCreation ? gallery.title : moreRecent.title);
    await expect(form).toHaveCount(0);
    const link = confirmation.locator('a[href$="/' + gallery.id + '/import"]');
    await expect(link).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('created.png') });
    await link.click();
    await page.locator('.admin-import input[type=file]:enabled').evaluate((input: HTMLInputElement) => {
      const transfer = new DataTransfer();
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 96;
      const context = canvas.getContext('2d')!;
      for (let index = 0; index < 3; index++) {
        context.fillStyle = 'hsl(' + index * 80 + ',45%,31%)';
        context.fillRect(0, 0, 128, 96);
        const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), char => char.charCodeAt(0));
        transfer.items.add(new File([bytes], (index + 1) + '.png', { type: 'image/png' }));
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.locator('.admin-import__complete p')).toHaveText(language === 'fr' ? '3 photos prêtes · Brouillon' : '3 photos ready · Draft');
    await expect(page.locator('#import-title')).toHaveText(gallery.title);
    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: info.outputPath('ready.png') });
    await page.locator('.admin-import__complete a').click();
    await expect(page.locator('#publication-title')).toBeFocused();
    const panel = page.locator('.publish-panel');
    await expect(panel.locator('.publish-panel__link-state')).toHaveText(language === 'fr'
      ? 'Inactif jusqu’à publication · Mot de passe requis' : 'Inactive until publication · Password required');
    const copy = panel.locator('.publish-panel__share-controls button');
    await expect(copy).toBeEnabled();
    const state = await panel.locator('.publish-panel__link-state').boundingBox();
    expect(state!.y + state!.height).toBeLessThanOrEqual((await copy.boundingBox())!.y);
    await expect(panel.locator('select')).toHaveValue('unlisted');
    await panel.screenshot({ path: info.outputPath('share.png') });
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page);
    await panel.locator('a[href$="/' + gallery.id + '"]').click();
    await expect(page.locator('.admin-cover__choice')).toHaveCount(3);
    const mode = page.locator('.admin-cover__mode button');
    await expect(mode).toHaveClass(/button--secondary/);
    await page.screenshot({ path: info.outputPath('detail.png') });
    await mode.click();
    await expect(mode).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.admin-cover__choice').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await mode.click();
    await expect(mode).toHaveAttribute('aria-pressed', 'false');
    const choice = page.locator('.admin-cover__choice').first();
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    expect(coverPhotoId).toBe(photos[0].id);
    await assertNoHorizontalOverflow(page);
    expect(creations).toBe(1);
  });
}
