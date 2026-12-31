import type { Hono } from 'hono';

import { ApiException } from '../../shared/errors/ApiError';
import type { AppEnv } from '../types';
import { MODEL_KEYS } from '../services/faceCapability';

export function registerFaceModelRoutes(app: Hono<AppEnv>): void {
  app.get('/models/:version/:filename', async (context) => {
    const requested = `${context.req.param('version')}/${context.req.param('filename')}`;
    const storageKey = MODEL_KEYS.get(requested);
    if (!storageKey || !context.env.MODELS_BUCKET) throw new ApiException('MODEL_NOT_FOUND', 'errors.modelNotFound', 404);
    const object = await context.env.MODELS_BUCKET.get(storageKey);
    if (!object) throw new ApiException('MODEL_NOT_FOUND', 'errors.modelNotFound', 404);
    context.header('Cache-Control', 'public, max-age=31536000, immutable');
    context.header('Content-Type', 'application/octet-stream');
    context.header('Content-Length', String(object.size));
    context.header('ETag', object.httpEtag);
    return context.body(object.body);
  });
}
