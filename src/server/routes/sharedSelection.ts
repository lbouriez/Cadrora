import type { Context, Hono } from 'hono';
import { ApiException } from '../../shared/errors/ApiError';
import {
  AdminSelectionUpdateSchema, IdSchema, SelectionHistoryQuerySchema, SelectionUpdateSchema,
} from '../../shared/schemas';
import { requireAdmin } from '../middleware/adminAuthorization';
import { hasSameOrigin } from '../middleware/adminCsrf';
import { applyCachePolicy } from '../middleware/cacheHeaders';
import { D1SharedSelection } from '../repositories/sharedSelection';
import type { AppEnv } from '../types';
import { hasCurrentEventAccess } from './public/access';
import { findEvent, isEventAvailable } from './public/data';

function invalid(): never {
  throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
}

function requireOrigin(context: Context<AppEnv>): void {
  if (!hasSameOrigin(context.req.url, context.req.header('Origin'))) {
    throw new ApiException('SELECTION_ORIGIN_REQUIRED', 'errors.adminOriginRequired', 403);
  }
}

function ownerEventId(context: Context<AppEnv>) {
  applyCachePolicy(context, 'admin');
  if (context.get('auth').admin?.access !== 'manage') {
    throw new ApiException('DEMO_READ_ONLY', 'errors.demoReadOnly', 403);
  }
  const id = IdSchema.safeParse(context.req.param('eventId'));
  return id.success ? id.data : invalid();
}

async function visitor(context: Context<AppEnv>) {
  applyCachePolicy(context, 'event-protected');
  const locator = IdSchema.safeParse(context.req.param('eventId'));
  if (!locator.success) invalid();
  const event = await findEvent(context.env.DB, locator.data);
  if (!event || event.access !== 'protected' || !isEventAvailable(event)) {
    throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
  }
  const authorized = await hasCurrentEventAccess(context, event);
  const version = context.get('auth').eventGrant?.accessVersion;
  if (!authorized || !version) throw new ApiException('EVENT_ACCESS_REQUIRED', 'errors.eventAccessRequired', 401);
  if (!event.retouchSelectionEnabled || !event.selectionQuota) {
    throw new ApiException('RETOUCH_SELECTION_CLOSED', 'errors.invalidRequest', 409);
  }
  return { id: event.id, version };
}

export function registerSharedSelectionRoutes(app: Hono<AppEnv>): void {
  app.get('/api/v1/galleries/:eventId/selection', async (context) => {
    const auth = await visitor(context);
    return context.json(await new D1SharedSelection(context.env.DB).read(auth.id, auth.version));
  });

  app.put('/api/v1/galleries/:eventId/selection', async (context) => {
    requireOrigin(context);
    const auth = await visitor(context);
    const input = SelectionUpdateSchema.safeParse(await context.req.json<unknown>().catch(() => null));
    if (!input.success) invalid();
    return context.json(await new D1SharedSelection(context.env.DB).guestUpdate(auth.id, auth.version, input.data));
  });

  app.get('/api/v1/admin/galleries/:eventId/selection', requireAdmin, async (context) => {
    const id = ownerEventId(context);
    const query = SelectionHistoryQuerySchema.safeParse(context.req.query());
    if (!query.success) invalid();
    return context.json(await new D1SharedSelection(context.env.DB).read(id, undefined, query.data.version));
  });

  app.put('/api/v1/admin/galleries/:eventId/selection', requireAdmin, async (context) => {
    requireOrigin(context);
    const id = ownerEventId(context);
    const input = AdminSelectionUpdateSchema.safeParse(await context.req.json<unknown>().catch(() => null));
    if (!input.success) invalid();
    return context.json(await new D1SharedSelection(context.env.DB).ownerUpdate(id, input.data));
  });
}
