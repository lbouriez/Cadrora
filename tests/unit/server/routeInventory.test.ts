import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../../src/server/app';
import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerAdminImportRoutes } from '../../../src/server/routes/admin/imports';
import { registerMaintenanceRoutes } from '../../../src/server/routes/admin/maintenance';
import { createAdminSiteRoutes } from '../../../src/server/routes/admin/site';
import { registerPortfolioRoutes } from '../../../src/server/routes/portfolio';
import { createPublicSiteRoutes } from '../../../src/server/routes/public/site';
import { registerServiceRoutes } from '../../../src/server/routes/services';
import type { AppEnv } from '../../../src/server/types';
import { SERVICE_VARIANT_WIDTHS } from '../../../src/shared/constants';
import * as schemas from '../../../src/shared/schemas';
import { galleryDatabase, seedGallery } from './galleryD1';
import { routeContracts } from './routeContracts';

const root = resolve('docs', 'technical');
const inventory = readFileSync(resolve(root, 'routes.md'), 'utf8');
const markers = new Set(['—', 'bytes', 'HTML', 'XML', 'text', 'binary', 'redirect', 'image', 'allowlist', '204']);
const sources = new Map<string, string>();
function source(path: string) {
  const contents = sources.get(path) ?? readFileSync(resolve(root, path), 'utf8');
  sources.set(path, contents);
  return contents;
}

function parseColumn(operation: string, column: string) {
  return column.split(', ').map(entry => {
    if (markers.has(entry)) return entry;
    const link = /^\[(\w+Schema)\]\((\.\.\/\.\.\/src\/shared\/schemas\/\w+\.ts)\)$/u.exec(entry);
    if (!link?.[1] || !link[2]) throw new Error('Missing schema link for ' + operation + ' ' + entry);
    if (!new RegExp('^export const ' + link[1] + '\\s*=', 'mu').test(source(link[2])) || !Object.hasOwn(schemas, link[1])) {
      throw new Error('Unknown schema for ' + operation + ' ' + entry);
    }
    return link[1];
  });
}

const entries = inventory.split('\n').filter((line) => line.startsWith('| `'))
  .map((line) => {
    const [methodPath, access, request, response, handler, extra] = line.slice(2, -2).split(' | ');
    if (!methodPath || !access || !request || !response || !handler || extra !== undefined) {
      throw new Error('Incomplete route inventory entry ' + line);
    }
    const operation = methodPath.slice(1, -1);
    return { operation, access, request: parseColumn(operation, request), response: parseColumn(operation, response), handler };
  });
// Hono represents app.use() as ALL. Ignore only known middleware scopes,
// including the separate owner-only maintenance boundary.
const middleware = new Set(['/*', '*', '/api/v1/admin/*', '/api/v1/*', '/api/v1/admin/maintenance/*']);
const routes = new Set(app.routes
  .filter(({ method, path }) => method !== 'ALL' || !middleware.has(path))
  .map(({ method, path }) => method + ' ' + path));

describe('operator route inventory', () => {
  it('covers every registered method and path once, including private media and HTML aliases', () => {
    expect(entries.map(({ operation }) => operation).sort(), 'Update docs/technical/routes.md with the method, path, access and schema links')
      .toEqual([...routes].sort());
  });

  it('binds each API and media operation to the expected inputs and all success alternatives', () => {
    const contracts = new Map(Object.entries(routeContracts));
    for (const { operation, access, request, response, handler } of entries) {
      expect(access).toMatch(/^(public|gallery|challenge|grant|admin|owner)$/u);
      const module = /^\[([\w/]+)\]\(\.\.\/\.\.\/src\/server\/routes\/\1\.ts\)$/u.exec(handler)?.[1];
      expect(module, operation).toBeTruthy();
      expect(source('../../src/server/routes/' + module + '.ts').length).toBeGreaterThan(0);
      if (operation.includes(' /api/') || contracts.has(operation) || [...request, ...response].some(value => !markers.has(value))) {
        expect([request, response], operation).toEqual(contracts.get(operation));
        contracts.delete(operation);
      }
    }
    expect([...contracts.keys()]).toEqual([]);
  });

  it('checks each published history window in its own policy sentence', () => {
    for (const [file, passage] of [
      ['contracts.md', /Application logs and scheduler history have a (\d+)-day retention period/u],
      ['maintenance.md', /Logs and run history are retained for (\d+) days/u],
      ['../api.md', /classified HTTP 5xx entries[^\n]+? (\d+)-day history/u],
      ['../api.md', /scheduled trigger purges history older than (\d+) days/u],
      ['../operations.md', /scheduled-run outcomes are recorded in D1 under a (\d+)-day retention policy/u],
      ['../operations.md', /purges application-log and run-history rows older than (\d+) days/u],
    ] as const) {
      expect(source(file).match(passage)?.[1], file + ' ' + passage.source).toBe(String(schemas.APP_LOG_RETENTION_DAYS));
    }
  });
});

// Resolve the links actually printed in the guide. The expected contract table
// cannot by itself establish whether the registered handlers honour the shapes.
function checkLinked(operation: keyof typeof routeContracts, column: 'request' | 'response', value: unknown, index = 0) {
  const name = entries.find(row => row.operation === operation)?.[column][index];
  if (!name || !name.endsWith('Schema') || !Object.hasOwn(schemas, name)) throw new Error('Missing schema for ' + operation);
  const schema = schemas[name as Extract<keyof typeof schemas, `${string}Schema`>];
  expect(schema.safeParse(value).success, operation + ' ' + column + ' ' + name).toBe(true);
}

describe('documented requests against the Worker routes', () => {
  const api = new Hono<AppEnv>();
  api.onError(errorBoundary);
  api.use('*', requestId);
  api.use('/api/v1/admin/*', mockAdmin());
  api.route('/api/v1', createPublicSiteRoutes());
  api.route('/api/v1/admin', createAdminSiteRoutes());
  registerAdminImportRoutes(api);
  registerMaintenanceRoutes(api);
  registerServiceRoutes(api);
  registerPortfolioRoutes(api);
  const modern = { 'X-Cadrora-Format': '2' };
  let data: ReturnType<typeof galleryDatabase>;
  const bindings = () => ({
    DB: data.db, MAX_STORAGE_BYTES: '9900000000', MAX_TOTAL_FACES: '39000', MAX_FACES_PER_EVENT: '10000',
  });
  beforeEach(() => { data = galleryDatabase(); });
  afterEach(() => { data.sqlite.close(); vi.unstubAllGlobals(); });

  it('reads settings, catalogues and owner history through their linked result schemas', async () => {
    for (const path of [
      '/api/v1/site', '/api/v1/services', '/api/v1/portfolio', '/api/v1/portfolio/categories',
      '/api/v1/admin/site', '/api/v1/admin/services', '/api/v1/admin/portfolio/collections',
      '/api/v1/admin/maintenance/overview', '/api/v1/admin/maintenance/jobs', '/api/v1/admin/maintenance/logs',
    ] as const) {
      const result = await api.request(path, { headers: modern }, bindings());
      expect(result.status, path).toBe(200);
      checkLinked(`GET ${path}`, 'response', await result.json());
    }
  });

  it('publishes a session card or just the revision for Home and About', async () => {
    const publish = 'POST /api/v1/admin/services/:id/image/:revision/publish';
    const checksum = 'c'.repeat(64);
    const env = { ...bindings(), MEDIA_BUCKET: {
      head: () => Promise.resolve({ size: 5, customMetadata: { checksumSha256: checksum } }),
      get: () => Promise.resolve({ body: new Response('image').body, size: 5, httpEtag: 'synthetic' }),
    } };
    for (const id of ['family', 'home-hero', 'about-hero']) {
      const path = '/api/v1/admin/services/' + id;
      const post = (suffix: string) => api.request(path + suffix, { method: 'POST', headers: modern }, env);
      const start = await post('/image-revision');
      expect(start.status).toBe(200);
      const body = await start.json<unknown>();
      checkLinked('POST /api/v1/admin/services/:id/image-revision', 'response', body);
      const { revision } = schemas.ServiceImageRevisionSchema.parse(body);
      checkLinked(publish, 'request', id);
      checkLinked(publish, 'request', { revision }, 1);
      for (const [variant, width] of Object.entries(SERVICE_VARIANT_WIDTHS)) {
        data.sqlite.prepare(`INSERT INTO site_service_variants VALUES
          (?, ?, ?, ?, 'image/jpeg', 5, ?, 240, ?, CURRENT_TIMESTAMP)`)
          .run(id, revision, variant, `site/services/${id}/${revision}/${variant}.jpg`, width, checksum);
      }
      const result = await post('/image/' + revision + '/publish');
      expect(result.status, id).toBe(200);
      const published = await result.json<unknown>();
      checkLinked(publish, 'response', published, id === 'family' ? 0 : 1);
      if (id === 'family') expect(published).toMatchObject({ id, imageRevision: revision });
      else expect(published).toEqual({ revision });
    }

    data.sqlite.exec("UPDATE site_services SET show_on_home = (id = 'family')");
    const image = await api.request('/home-hero-image/medium', {}, env);
    expect(image.status).toBe(200);
    expect(image.headers.get('Content-Type')).toBe('image/jpeg');
    const redirect = await api.request('/home-hero-image/medium?source=first-session', {}, env);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('Location')).toMatch(/^\/service-media\/family\/\d+\/medium$/u);
  });

  it('allows a PNG only as a retained original, with the documented variant and headers', async () => {
    const upload = 'PUT /api/v1/admin/photos/:photoId/variants/:variant';
    seedGallery(data.sqlite);
    data.sqlite.exec(`DELETE FROM photo_variants;
      UPDATE imports SET state='processing', completed_photos=0, keep_originals=0;
      UPDATE photos SET state='pending', content_type='image/png'`);
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    checkLinked(upload, 'request', 'original');
    checkLinked(upload, 'request', {
      byteSize: bytes.length, checksumSha256: checksum, contentType: 'image/png', height: 360, width: 640,
    }, 1);
    vi.stubGlobal('FixedLengthStream', class extends TransformStream<Uint8Array, Uint8Array> {
      constructor(length: number) { super(); expect(length).toBe(bytes.length); }
    });
    const put = vi.fn(async (_key: string, stream: ReadableStream) => {
      const body = await new Response(stream).arrayBuffer();
      return { size: body.byteLength };
    });
    const send = (variant: string) => api.request('/api/v1/admin/photos/photo-1/variants/' + variant, {
      body: bytes, method: 'PUT', headers: {
        'Content-Type': 'image/png', 'X-Cadrora-Byte-Size': String(bytes.length), 'X-Cadrora-Checksum-Sha256': checksum,
        'X-Cadrora-Width': '640', 'X-Cadrora-Height': '360',
      },
    }, { ...bindings(), MEDIA_BUCKET: { put } });
    expect((await send('original')).status).toBe(422);
    data.sqlite.exec('UPDATE imports SET keep_originals=1');
    expect((await send('thumb')).status).toBe(422);
    const result = await send('original');
    expect(result.status).toBe(200);
    const saved = await result.json<unknown>();
    checkLinked(upload, 'response', saved);
    expect(saved).toMatchObject({ variant: { variant: 'original', contentType: 'image/png' } });
    expect(put).toHaveBeenCalledOnce();
  });
});
