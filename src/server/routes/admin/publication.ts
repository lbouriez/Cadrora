import type { Context, Hono } from 'hono';

import { ApiException } from '../../../shared/errors/ApiError';
import {
  IdSchema,
  PublicationSummarySchema,
  PublishEventInputSchema,
  UpdatePublicationInputSchema,
  UsageSnapshotSchema,
} from '../../../shared/schemas';
import type { PublicationState, UpdatePublicationInput } from '../../../shared/schemas';
import { D1PublicationRepository } from '../../repositories/publicationRepository';
import type { PublicationRepository } from '../../repositories/publicationRepository';
import type { AppEnv } from '../../types';
import { edgeExecutionContext, tryImmediateGalleryCachePurge } from '../../services/galleryCachePurge';

export interface PublicationRouteDependencies {
  now: () => string;
  repository: (context: Context<AppEnv>) => PublicationRepository;
}

const defaultDependencies: PublicationRouteDependencies = {
  now: () => new Date().toISOString(),
  repository: (context) => new D1PublicationRepository(context.env.DB),
};

function requireAdmin(context: Context<AppEnv>): void {
  if (!context.get('auth').admin) {
    throw new ApiException('ADMIN_AUTH_REQUIRED', 'errors.adminAuthRequired', 401);
  }
  context.set('cachePolicy', 'admin');
}

export function registerPublicationRoutes(
  app: Hono<AppEnv>,
  dependencies: PublicationRouteDependencies = defaultDependencies,
): void {
  const updatePublication = async (
    context: Context<AppEnv>, eventId: string, state: PublicationState, additions?: UpdatePublicationInput['additions'],
  ) => {
    const repository = dependencies.repository(context);
    const result = additions
      ? await repository.updatePublication(eventId, state, dependencies.now(), additions)
      : await repository.updatePublication(eventId, state, dependencies.now());
    if (result.status !== 'updated') {
      if (result.status === 'expired') throw new ApiException('GALLERY_ACCESS_EXPIRED', 'errors.invalidPublishRequest', 409);
      if (result.status === 'stale') throw new ApiException('PUBLICATION_CHANGED', 'errors.invalidPublishRequest', 409);
      if (result.status === 'not-found') throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
      if (result.status === 'not-ready') throw new ApiException('EVENT_NOT_READY', 'errors.eventNotReady', 409);
      if (result.status === 'public-disabled') throw new ApiException('PUBLIC_GALLERIES_DISABLED', 'errors.invalidRequest', 409);
      throw new ApiException('EVENT_NOT_PUBLISHED', 'errors.invalidPublishRequest', 409);
    }
    if (result.cachePurgeJobId) {
      await tryImmediateGalleryCachePurge(context.env.DB, edgeExecutionContext(context), eventId, result.cachePurgeJobId, dependencies.now());
    }
    return context.json(PublicationSummarySchema.parse(result.summary));
  };

  app.get('/api/v1/admin/galleries/:eventId/publication', async (context) => {
    requireAdmin(context);
    const eventIdResult = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventIdResult.success) throw new ApiException('INVALID_EVENT_ID', 'errors.invalidEventId', 400);
    const summary = await dependencies.repository(context).publicationSummary(eventIdResult.data);
    if (!summary) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    return context.json(PublicationSummarySchema.parse(summary));
  });

  app.post('/api/v1/admin/galleries/:eventId/publish', async (context) => {
    requireAdmin(context);
    const eventIdResult = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventIdResult.success) throw new ApiException('INVALID_EVENT_ID', 'errors.invalidEventId', 400);
    const inputResult = PublishEventInputSchema.safeParse(await context.req.json<unknown>().catch(() => null));
    if (!inputResult.success) throw new ApiException('INVALID_PUBLISH_REQUEST', 'errors.invalidPublishRequest', 400);
    return updatePublication(context, eventIdResult.data, inputResult.data.visibility);
  });

  app.put('/api/v1/admin/galleries/:eventId/publication', async (context) => {
    requireAdmin(context);
    const eventIdResult = IdSchema.safeParse(context.req.param('eventId'));
    if (!eventIdResult.success) throw new ApiException('INVALID_EVENT_ID', 'errors.invalidEventId', 400);
    const inputResult = UpdatePublicationInputSchema.safeParse(await context.req.json<unknown>().catch(() => null));
    if (!inputResult.success) throw new ApiException('INVALID_PUBLISH_REQUEST', 'errors.invalidPublishRequest', 400);
    return updatePublication(context, eventIdResult.data, inputResult.data.state, inputResult.data.additions);
  });

  app.delete('/api/v1/admin/photos/:photoId', async (context) => {
    requireAdmin(context);
    const photoIdResult = IdSchema.safeParse(context.req.param('photoId'));
    if (!photoIdResult.success) throw new ApiException('INVALID_PHOTO_ID', 'errors.invalidPhotoId', 400);
    const photoId = photoIdResult.data;
    const deleted = await dependencies.repository(context).deletePhoto(photoId, dependencies.now());
    if (!deleted) throw new ApiException('PHOTO_NOT_FOUND', 'errors.photoNotFound', 404);
    return context.body(null, 204);
  });

  app.get('/api/v1/admin/usage', async (context) => {
    requireAdmin(context);
    const usage = await dependencies.repository(context).usage(dependencies.now());
    return context.json(UsageSnapshotSchema.parse(usage));
  });
}
