import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { demoReadOnly } from '../../../src/server/middleware';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import type { AppEnv } from '../../../src/server/types';

function demoApp() {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.onError(errorBoundary);
  app.use('*', async (context, next) => {
    context.set('auth', {
      admin: {
        access: 'read-only',
        authMode: 'demo',
        createdAt: '2030-01-01T00:00:00.000Z',
        expiresAt: '2030-01-01T01:00:00.000Z',
        id: 'demo:test',
        revokedAt: null,
        subject: 'demo',
      },
    });
    await next();
  });
  app.use('/api/v1/admin/*', demoReadOnly);
  return app;
}

describe('demo read-only API boundary', () => {
  it('allows only the explicit safe read endpoints', async () => {
    const app = demoApp();
    app.get('/api/v1/admin/galleries', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/galleries/:eventId', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/galleries/:eventId/publication', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/site', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/portfolio/categories', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/portfolio/collections', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/portfolio/collections/:id', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/portfolio/:id/image/:variant', (context) => context.json({ ok: true }));
    expect((await app.request('/api/v1/admin/galleries')).status).toBe(200);
    expect((await app.request('/api/v1/admin/galleries/demo-private')).status).toBe(200);
    expect((await app.request('/api/v1/admin/galleries/event-1/publication')).status).toBe(200);
    expect((await app.request('/api/v1/admin/site')).status).toBe(200);
    expect((await app.request('/api/v1/admin/portfolio/categories')).status).toBe(200);
    expect((await app.request('/api/v1/admin/portfolio/collections')).status).toBe(200);
    expect((await app.request('/api/v1/admin/portfolio/collections/collection-1')).status).toBe(200);
    expect((await app.request('/api/v1/admin/portfolio/photo-1/image/small')).status).toBe(200);
  });

  it.each([
    ['POST', '/categories'], ['POST', '/collections'], ['PATCH', '/collections/collection-1'],
    ['DELETE', '/collections/collection-1'], ['POST', ''], ['PATCH', '/photo-1'],
    ['PUT', '/photo-1/image/small'], ['POST', '/photo-1/publish'], ['DELETE', '/photo-1'],
    ['GET', ''], ['GET', '/categories/export'], ['GET', '/collections/collection-1/export'],
    ['GET', '/photo-1/image/original'],
  ])('keeps %s /portfolio%s inaccessible', async (method, path) => {
    const app = demoApp();
    const handle = vi.fn();
    app.all('/api/v1/admin/*', (context) => {
      handle();
      return context.json({ ok: true });
    });
    const response = await app.request('/api/v1/admin/portfolio' + path, { method });
    expect(response.status).toBe(403);
    expect(handle).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({ code: 'DEMO_READ_ONLY' });
  });

  it('rejects mutations before a repository handler can run', async () => {
    const app = demoApp();
    const mutate = vi.fn();
    app.post('/api/v1/admin/galleries', (context) => {
      mutate();
      return context.json({ ok: true });
    });
    const response = await app.request('/api/v1/admin/galleries', { method: 'POST' });
    expect(response.status).toBe(403);
    expect(mutate).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({ code: 'DEMO_READ_ONLY' });
  });

  it('fails closed for a future non-allowlisted GET endpoint', async () => {
    const app = demoApp();
    app.get('/api/v1/admin/export', (context) => context.json({ ok: true }));
    app.get('/api/v1/admin/galleries/:eventId/export', (context) => context.json({ ok: true }));
    expect((await app.request('/api/v1/admin/export')).status).toBe(403);
    expect((await app.request('/api/v1/admin/galleries/demo-private/export')).status).toBe(403);
  });
});
