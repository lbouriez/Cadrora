import type { Page } from '@playwright/test';
import { expect, mockGallery, test } from './fixtures';

const selectedImage = '.photo-viewer__slide[aria-hidden="false"] .photo-viewer__image';

async function openViewer(page: Page) {
  await mockGallery(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/e/mariage-lumiere/photo/photo-1');
  await expect(page.locator(selectedImage)).toBeVisible();
}

// CSS viewport units and aspect ratios can round to different subpixels across engines.
async function expectFittedImage(page: Page, width: number, height: number, ratio: number) {
  await expect.poll(async () => {
    const box = await page.locator(selectedImage).boundingBox();
    if (!box) return Infinity;
    return Math.max(
      Math.abs(box.width - Math.min(width, height * ratio)),
      Math.abs(box.height - Math.min(height, width / ratio)),
      Math.abs(box.x * 2 + box.width - width),
      Math.abs(box.y * 2 + box.height - height),
    );
  }).toBeLessThan(1);
}

test('la photo entière et les commandes restent centrées du téléphone au portable', async ({ page }) => {
  await openViewer(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await expect(dialog.locator('.photo-viewer__rail')).toBeHidden();
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 884], [884, 829], [820, 1180], [1180, 820], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    for (const [number, ratio] of [[1, 3 / 2], [2, 2 / 3]]) {
      await expect(dialog.locator('.photo-viewer__counter')).toHaveText(`${number} / 2`);
      await expectFittedImage(page, width, height, ratio);
      await expect(page.locator(selectedImage + ' > img').first()).toHaveCSS('object-fit', 'contain');
      await page.keyboard.press(number === 1 ? 'ArrowRight' : 'ArrowLeft');
    }
    const buttons = await dialog.locator('.modal__header .icon-button, .photo-viewer__counter, .photo-viewer__controls button')
      .evaluateAll(elements => elements.map(element => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
      }));
    for (const [i, button] of buttons.entries()) {
      expect(button.width).toBeGreaterThanOrEqual(44);
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(button.x).toBeGreaterThanOrEqual(0);
      expect(button.y).toBeGreaterThanOrEqual(0);
      expect(button.x + button.width).toBeLessThanOrEqual(width);
      expect(button.y + button.height).toBeLessThanOrEqual(height);
      for (const other of buttons.slice(i + 1)) {
        expect(Math.abs(button.cx - other.cx) >= (button.width + other.width) / 2 ||
          Math.abs(button.cy - other.cy) >= (button.height + other.height) / 2).toBe(true);
      }
    }
    const [previous, heart, next] = buttons.slice(-3);
    expect(heart.cx).toBeCloseTo(width / 2, 1);
    expect((previous.cx + next.cx) / 2).toBeCloseTo(heart.cx, 1);
    expect(heart.cy).toBeGreaterThan(height / 2);
    expect(previous.cy).toBe(heart.cy);
    expect(next.cy).toBe(heart.cy);
    const [close, counter] = buttons;
    const zoom = buttons[buttons.length - 4];
    expect(counter.cx).toBeLessThan(zoom.cx);
    expect(zoom.cx).toBeLessThan(close.cx);
    expect(zoom.cy).toBe(close.cy);
    expect(counter.cy).toBe(close.cy);
    expect(close.cy).toBeLessThan(height / 2);
  }
});

test('le zoom, le changement de photo et la rotation préservent le cadrage initial', async ({ page }) => {
  await openViewer(page);
  const image = page.locator(selectedImage);
  const zoom = page.locator('.photo-viewer__zoom');
  const viewport = page.locator('.photo-viewer__viewport');
  await zoom.click();
  await expect(zoom).toHaveAccessibleName(/Afficher la photo entière|Show full photo/);
  await expect(viewport).toHaveAttribute('data-zoomed', '');
  expect((await image.boundingBox())?.height).toBeCloseTo(844, 0);
  await zoom.click();
  await expect(image).toHaveCSS('transform', 'none');
  await viewport.dblclick({ position: { x: 250, y: 420 } });
  await expect(viewport).toHaveAttribute('data-zoomed', '');
  const enlarged = await image.boundingBox();
  expect(enlarged?.x).toBeLessThan((390 - (enlarged?.width ?? 0)) / 2);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.photo-viewer__counter')).toHaveText('2 / 2');
  await expect(viewport).not.toHaveAttribute('data-zoomed');
  await expect(image).toHaveCSS('transform', 'none');
  await page.keyboard.press('+');
  await expect(viewport).toHaveAttribute('data-zoomed', '');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(viewport).not.toHaveAttribute('data-zoomed');
  await expectFittedImage(page, 844, 390, 2 / 3);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.photo-viewer__counter')).toHaveText('1 / 2');
  await expect(image).toHaveCSS('transform', 'none');
  await viewport.click();
  await expect(zoom).toBeHidden();
  await expect(page.locator('.photo-viewer__controls')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(zoom).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(zoom).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(zoom).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('navigation tactile', () => {
  test.use({ hasTouch: true });

  test('un appui masque les commandes et un double appui agrandit la photo', async ({ page }) => {
    await openViewer(page);
    const viewport = page.locator('.photo-viewer__viewport');
    const zoom = page.locator('.photo-viewer__zoom');
    const image = page.locator(selectedImage);
    await page.touchscreen.tap(195, 422);
    await expect(zoom).toBeHidden();
    await page.touchscreen.tap(195, 422);
    await expect(zoom).toBeVisible();
    await page.touchscreen.tap(195, 422);
    await page.touchscreen.tap(195, 422);
    await expect(viewport).toHaveAttribute('data-zoomed', '');
    await zoom.tap();
    await expect(image).toHaveCSS('transform', 'none');
    const counter = page.locator('.photo-viewer__counter');
    await counter.tap();
    const rail = page.locator('.photo-viewer__rail');
    await expect(rail.locator('button').first()).toHaveAttribute('aria-current', 'true');
    await rail.locator('button').last().tap();
    await expect(rail).toBeHidden();
    await expect(counter).toHaveText('2 / 2');
    await expectFittedImage(page, 390, 844, 2 / 3);
  });

  test('distingue un pincement, un déplacement et un balayage', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Le pincement multipoint utilise le protocole de Chromium.');
    await openViewer(page);
    const zoom = page.locator('.photo-viewer__zoom');
    const image = page.locator(selectedImage);
    const session = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) =>
      session.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x, id) => ({ id, x, y: 422 })) });
    await touch('touchStart', 145, 245);
    await touch('touchMove', 95, 295);
    await touch('touchMove', 45, 345);
    await touch('touchEnd');
    await expect.poll(async () => (await image.boundingBox())?.width).toBeCloseTo(1170, 0);
    await touch('touchStart', 315);
    await touch('touchMove', 170);
    await touch('touchMove', 50);
    await touch('touchEnd');
    await expect.poll(async () => (await image.boundingBox())?.x).toBeCloseTo(-655, 0);
    await expect(page.locator('.photo-viewer__counter')).toHaveText('1 / 2');
    await zoom.tap();
    await touch('touchStart', 315);
    await touch('touchMove', 180);
    await touch('touchMove', 50);
    await touch('touchEnd');
    await expect(page.locator('.photo-viewer__counter')).toHaveText('2 / 2');
    await expect(zoom).toBeVisible();
    await expect(image).toHaveCSS('transform', 'none');
    await session.detach();
  });
});
