import { expect, test } from './fixtures';

const eventId = 'event-resume';
const importId = 'import-paused';

test('redirige une page admin non authentifiee vers la connexion', async ({ page }) => {
  const response = await page.goto('/admin');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/admin\/login$/);
  await expect(page.getByRole('heading', { name: /connexion photographe|photographer sign in/i })).toBeVisible();
});

test('reprend au troisieme lot un journal local de 200 photos et rejette un format non pris en charge', async ({ page }) => {
  await page.addInitScript(({ seededEventId, seededImportId }) => {
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, location.origin).pathname;
      if (init?.method === 'POST' && path.endsWith(`/galleries/${seededEventId}/imports`)) {
        return new Response(JSON.stringify({
          import: {
            completedPhotos: 100,
            createdAt: '2026-09-20T15:00:00.000Z',
            eventId: seededEventId,
            id: seededImportId,
            state: 'processing',
            totalPhotos: 200,
            updatedAt: '2026-09-20T16:00:00.000Z',
          },
        }), { headers: { 'Content-Type': 'application/json' } });
      }
      if (init?.method === 'POST' && path.endsWith(`/imports/${seededImportId}/photos`)) {
        const record = globalThis as typeof globalThis & { __cadroraResumedDeclaration?: unknown };
        record.__cadroraResumedDeclaration = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
        return new Response(
          JSON.stringify({ code: 'UPSTREAM_UNAVAILABLE', message: 'errors.unavailable', requestId: 'request-e2e' }),
          { headers: { 'Content-Type': 'application/json' }, status: 503 },
        );
      }
      return originalFetch(input, init);
    };
  }, { seededEventId: eventId, seededImportId: importId });

  await page.route('**/api/v1/admin/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/session')) {
      await route.fulfill({
        body: JSON.stringify({
          access: 'manage',
          authMode: 'password',
          createdAt: '2026-09-20T15:00:00.000Z',
          expiresAt: '2030-09-20T23:00:00.000Z',
          id: 'session-e2e',
          revokedAt: null,
          subject: 'photographe@example.test',
        }),
        contentType: 'application/json',
      });
      return;
    }
    if (path.endsWith('/publication')) {
      await route.fulfill({
        body: JSON.stringify({
          eventId, indexingPhotos: 0, offlineAt: null, publishedAt: null,
          publishedPhotos: 0, readyPhotos: 0, totalPhotos: 0, visibility: 'draft',
        }),
        contentType: 'application/json',
      });
      return;
    }
    if (request.method() === 'GET' && path.endsWith('/import-recovery')) {
      await route.fulfill({ body: JSON.stringify({ photos: [] }), contentType: 'application/json' });
      return;
    }
    if (request.method() === 'GET' && path.endsWith('/admin/galleries')) {
      await route.fulfill({
        body: JSON.stringify({ events: [{
          access: 'public', allowDownloads: false, coverPhotoId: null,
          createdAt: '2026-09-20T15:00:00.000Z', deletingAt: null, description: null, service: null,
          faceSearchEnabled: false, id: eventId, keepOriginals: false, nearbySearchEnabled: false,
          offlineAt: null, retentionDays: null, revision: 0, showPhotoMetadata: false, retouchSelectionEnabled: true, showOnGalleryPage: true,
          storageBytes: 0,
          photoCount: 0,
          slug: 'event-resume', startsAt: '2026-09-20T16:00:00.000Z', timezone: 'America/Toronto',
          title: 'Resume test', updatedAt: '2026-09-20T16:00:00.000Z', visibility: 'draft',
        }], nextCursor: null }),
        contentType: 'application/json',
      });
      return;
    }
    if (request.method() === 'GET' && path.endsWith(`/admin/galleries/${eventId}`)) {
      await route.fulfill({
        body: JSON.stringify({
          access: 'public', allowDownloads: false, coverPhotoId: null,
          createdAt: '2026-09-20T15:00:00.000Z', deletingAt: null, description: null, service: null,
          faceSearchEnabled: false, id: eventId, keepOriginals: false, nearbySearchEnabled: false,
          offlineAt: null, retentionDays: null, revision: 0, showPhotoMetadata: false, retouchSelectionEnabled: true, showOnGalleryPage: true,
          storageBytes: 0, photoCount: 0,
          slug: 'event-resume', startsAt: '2026-09-20T16:00:00.000Z', timezone: 'America/Toronto',
          title: 'Resume test', updatedAt: '2026-09-20T16:00:00.000Z', visibility: 'draft',
        }),
        contentType: 'application/json',
      });
      return;
    }
    await route.fulfill({ body: '{}', contentType: 'application/json', status: 404 });
  });

  await page.goto('/admin/login');
  await page.evaluate(async ({ eventId: seededEventId, importId: seededImportId }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('cadrora-import-journal', 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        const jobs = database.createObjectStore('jobs', { keyPath: 'id' });
        jobs.createIndex('eventId', 'eventId', { unique: false });
        database.createObjectStore('chunks', { keyPath: ['importId', 'number'] });
        database.createObjectStore('files', { keyPath: ['importId', 'sourceIndex'] });
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB setup failed'));
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction(['jobs', 'chunks', 'files'], 'readwrite');
        transaction.objectStore('jobs').put({
          createdAt: '2026-09-20T15:00:00.000Z',
          eventId: seededEventId,
          id: seededImportId,
          state: 'paused',
          totalPhotos: 200,
          updatedAt: '2026-09-20T16:00:00.000Z',
        });
        const chunks = transaction.objectStore('chunks');
        const files = transaction.objectStore('files');
        for (let chunkNumber = 0; chunkNumber < 4; chunkNumber += 1) {
          const photos = Array.from({ length: 50 }, (_, offset) => {
            const sourceIndex = chunkNumber * 50 + offset;
            return {
              contentType: 'image/jpeg',
              filename: `photo-${sourceIndex + 1}.jpg`,
              height: 800,
              id: `photo-${String(sourceIndex + 1).padStart(3, '0')}`,
              sourceIndex,
              sortKey: String(sourceIndex).padStart(8, '0'),
              state: chunkNumber < 2 ? 'finalized' : 'pending',
              width: 1200,
            };
          });
          chunks.put({
            importId: seededImportId,
            number: chunkNumber,
            photos,
            state: chunkNumber < 2 ? 'finalized' : 'pending',
            updatedAt: '2026-09-20T16:00:00.000Z',
          });
          for (const photo of photos) {
            files.put({
              file: new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], photo.filename, { type: 'image/jpeg' }),
              importId: seededImportId,
              sourceIndex: photo.sourceIndex,
            });
          }
        }
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB seed failed'));
      };
    });
  }, { eventId, importId });

  await page.evaluate((id) => {
    history.pushState({}, '', `/admin/galleries/${id}/import`);
    dispatchEvent(new PopStateEvent('popstate'));
  }, eventId);

  await expect(page.getByRole('heading', { name: /démarrer l'importation pour Resume test|start import for Resume test/i })).toBeVisible();
  const resume = page.getByRole('button', { name: /reprendre l'importation|resume import/i });
  await expect(resume).toBeVisible();
  await page.getByRole('link', { name: /réglages de la galerie|gallery settings/i }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/galleries/${eventId}$`));
  await expect(page.getByRole('heading', { name: /réglages — Resume test|settings — Resume test/i })).toBeVisible();
  await page.goBack();
  await expect(resume).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const publishButton = page.getByRole('button', { name: /publier la galerie|publish gallery/i });
  const settingsLink = page.getByRole('link', { name: /réglages de la galerie|gallery settings/i });
  await expect(publishButton).toBeVisible();
  await expect(settingsLink).toBeVisible();
  const publishBounds = await publishButton.boundingBox();
  const settingsBounds = await settingsLink.boundingBox();
  expect(publishBounds && settingsBounds && (
    publishBounds.x + publishBounds.width <= settingsBounds.x
    || publishBounds.y + publishBounds.height <= settingsBounds.y
  )).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 900 });

  await resume.click();
  await expect(page.getByText('100/200')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(/arrêtée|stopped|reprendre|resume/i);
  const resumedDeclaration = await page.evaluate(() => {
    const record = globalThis as typeof globalThis & { __cadroraResumedDeclaration?: unknown };
    return record.__cadroraResumedDeclaration;
  }) as { chunkNumber: number; photos: unknown[] } | undefined;
  expect(resumedDeclaration?.chunkNumber).toBe(2);
  expect(resumedDeclaration?.photos).toHaveLength(50);

  await page.locator('input[type="file"]').setInputFiles({
    buffer: Buffer.from('not an image'),
    mimeType: 'text/plain',
    name: 'notes.txt',
  });
  await expect(page.getByText(/notes\.txt/)).toContainText(/seuls les fichiers JPEG|only JPEG/i);

  let cancelRequests = 0;
  await page.route(`**/api/v1/admin/imports/${importId}/cancel`, async (route) => {
    cancelRequests += 1;
    await route.fulfill({
      body: JSON.stringify({ code: 'IMPORT_NOT_FOUND', message: 'Not found', requestId: 'request-e2e' }),
      contentType: 'application/json', status: 404,
    });
  });
  await page.locator('.admin-shell__nav').getByRole('link', { name: /^(galeries|galleries)$/i }).click();
  await page.getByRole('link', { name: /importer des photos|import photos/i }).click();
  await page.getByRole('button', { name: /annuler l'importation|cancel import/i }).click();
  await expect(page.getByRole('button', { name: /reprendre l'importation|resume import/i })).toHaveCount(0);
  expect(cancelRequests).toBe(1);

  let holdRefresh = false;
  let releaseRefresh = () => {};
  const refreshReady = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  await page.route(`**/api/v1/admin/galleries/${eventId}/import-recovery*`, async (route) => {
    if (holdRefresh && route.request().url().endsWith('?batches=all')) await refreshReady;
    await route.fulfill({
      body: JSON.stringify({ photos: [{
        id: 'pending-photo', filename: 'original.jpg', sourceSha256: 'a'.repeat(64),
        keepOriginals: false, missingVariants: ['large', 'download'],
      }] }),
      contentType: 'application/json',
    });
  });
  await page.locator('.admin-shell__nav').getByRole('link', { name: /^(galeries|galleries)$/i }).click();
  await page.getByRole('link', { name: /importer des photos|import photos/i }).click();
  await expect(page.getByRole('heading', { name: /photos incomplètes \(1\)|unfinished photos \(1\)/i })).toBeVisible();
  await expect(page.getByText('original.jpg')).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(1);
  await expect(page.getByText(/déposez des photos ici|drop photos here/i)).toHaveCount(0);
  const picker = page.locator('input[type="file"]');
  holdRefresh = true;
  try {
    const refreshing = page.waitForRequest('**/import-recovery?batches=all');
    await picker.setInputFiles({
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mimeType: 'image/jpeg', name: 'original.jpg',
    });
    await refreshing;
    await expect(picker).toBeDisabled();
    await expect(page.getByRole('status')).toHaveCount(1);
    await expect(page.getByRole('status')).toContainText(/aucun fichier sélectionné|none of the selected files/i);
  } finally { releaseRefresh(); }
  await expect(picker).toBeEnabled();
});
