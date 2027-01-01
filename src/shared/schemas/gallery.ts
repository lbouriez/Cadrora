import { z } from '../zod';
import { supportsGalleryTimeZone } from '../galleryDate';
import { galleryListingDefault } from '../galleryLifecycle';

import { EventAccessSchema, EventSchema, EventVisibilitySchema, GalleryServiceSchema } from './event';
import { CursorSchema, IdSchema, IsoDateTimeSchema, SlugSchema } from './primitives';

export const PublicEventSchema = EventSchema.pick({
  id: true,
  slug: true,
  title: true,
  description: true,
  localizedCopy: true,
  service: true,
  startsAt: true,
  timezone: true,
  coverPhotoId: true,
  visibility: true,
  access: true,
  allowDownloads: true,
  faceSearchEnabled: true,
  nearbySearchEnabled: true,
  showPhotoMetadata: true,
  retouchSelectionEnabled: true,
  selectionQuota: true,
  createdAt: true,
  retentionDays: true,
  revision: true,
  updatedAt: true,
}).extend({
  coverPhotoUrl: z.string().startsWith('/media/').nullable(),
  accessEndsAt: IsoDateTimeSchema.optional(),
  faceSearchExpiresAt: IsoDateTimeSchema.optional(),
});

export const AdminCoverPhotoQuerySchema = z.object({
  offset: z.coerce.number().int().nonnegative().default(0),
}).strict();

const PendingReplacementSchema = z.object({
  importId: IdSchema,
  stagedPhotoId: IdSchema,
  expectedRevision: z.number().int().nonnegative(),
  filename: z.string().min(1).max(512),
  thumbnailUrl: z.string().startsWith('/api/v1/admin/galleries/'),
  canApply: z.boolean(),
}).strict();
export type PendingReplacement = z.infer<typeof PendingReplacementSchema>;

export const AdminCoverPhotosSchema = z.object({
  photos: z.array(z.object({
    id: IdSchema,
    filename: z.string().min(1).max(512),
    thumbnailUrl: z.string().startsWith('/api/v1/admin/galleries/'),
    pendingReplacement: PendingReplacementSchema.optional(),
  })),
  nextOffset: z.number().int().nonnegative().nullable(),
  cleanup: z.object({
    pending: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
  }).optional(),
});

export const AdminFavoritePhotosQuerySchema = z.object({
  offset: z.coerce.number().int().nonnegative().default(0),
  view: z.enum(['retouch', 'favorites']).default('retouch'),
}).strict();

export const AdminFavoritePhotoSchema = z.object({
  id: IdSchema,
  eventId: IdSchema,
  filename: z.string().min(1).max(512),
  revision: z.number().int().nonnegative(),
  thumbnailUrl: z.string().startsWith('/api/v1/admin/galleries/'),
  downloadUrl: z.string().startsWith('/api/v1/admin/galleries/'),
  pendingImportId: IdSchema.nullable(),
  pendingReplacement: PendingReplacementSchema.optional(),
  replaceable: z.boolean(),
});

export const AdminFavoritePhotosSchema = z.object({
  photos: z.array(AdminFavoritePhotoSchema),
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
}).strict();

const ReplacementDecisionSchema = PendingReplacementSchema.pick({ stagedPhotoId: true, expectedRevision: true })
  .extend({ action: z.enum(['apply', 'discard']) }).strict();
export type ReplacementDecision = z.infer<typeof ReplacementDecisionSchema>;
export const ReplacePhotoRequestSchema = z.object({
  importId: IdSchema, review: ReplacementDecisionSchema.optional(),
}).strict();
export const ReplacePhotoResponseSchema = z.object({ photoId: IdSchema, revision: z.number().int().nonnegative() }).strict();

export const ProtectedGalleryPreviewSchema = z.object({
    id: IdSchema,
    slug: SlugSchema,
    title: EventSchema.shape.title,
    description: EventSchema.shape.description,
    localizedCopy: EventSchema.shape.localizedCopy,
    service: GalleryServiceSchema.nullable(),
    startsAt: IsoDateTimeSchema,
    sessionDate: z.iso.date().optional(),
    accessEndsAt: IsoDateTimeSchema.optional(),
    createdAt: IsoDateTimeSchema,
}).strict();

export const PublicEventListSchema = z.object({
  events: z.array(PublicEventSchema),
  protectedGalleries: z.array(ProtectedGalleryPreviewSchema),
  nextCursor: CursorSchema.nullable(),
});

export const PublicGalleryAccessSchema = z.enum(['all', 'public']);
export const PublicGalleryCursorSchema = z.object({
  access: PublicGalleryAccessSchema,
  startsAt: IsoDateTimeSchema,
  id: IdSchema,
}).strict();
export const PublicGalleryListQuerySchema = z.object({
  access: PublicGalleryAccessSchema.default('all'),
  cursor: CursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
}).strict();

export const AdminEventSchema = EventSchema.extend({
  faceSearchAvailable: z.boolean().optional(),
  photoCount: z.number().int().nonnegative(),
  storageBytes: z.number().int().nonnegative(),
});
export type AdminEvent = z.infer<typeof AdminEventSchema>;

export const AdminEventListSchema = z.object({
  faceSearchAvailable: z.boolean().optional(),
  events: z.array(AdminEventSchema),
  nextCursor: CursorSchema.nullable(),
}).strict();

export const AdminEventCursorSchema = z.object({
  startsAt: IsoDateTimeSchema,
  id: IdSchema,
}).strict();

export const AdminEventListQuerySchema = z.object({
  cursor: CursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
}).strict();

export const AdminGalleryViewResponseSchema = z.object({ slug: SlugSchema }).strict();

export const PhotoSourceSchema = z.object({
  url: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  contentType: z.enum(['image/jpeg', 'image/webp']),
});

export const PublicPhotoSchema = z.object({
  id: IdSchema,
  eventId: IdSchema,
  filename: z.string().min(1).max(512),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  capturedAt: IsoDateTimeSchema.nullable(),
  sortKey: z.string().min(1).max(256),
  revision: z.number().int().nonnegative(),
  sources: z.array(PhotoSourceSchema).min(1),
  downloadUrl: z.string().min(1).nullable(),
  liked: z.boolean(),
  selectedForRetouch: z.boolean(),
});

export const PhotoFavoriteRequestSchema = z.object({ liked: z.boolean() }).strict();
export const PhotoFavoriteResponseSchema = z.object({ liked: z.boolean() }).strict();
export const PhotoFavoriteParamsSchema = z.object({ eventId: IdSchema, photoId: IdSchema }).strict();
export const PhotoRetouchRequestSchema = z.object({ selected: z.boolean() }).strict();
export const PhotoRetouchResponseSchema = z.object({ selected: z.boolean() }).strict();

export const PublicPhotoPageSchema = z.object({
  totalPublished: z.number().int().nonnegative().optional(),
  eventRevision: z.number().int().nonnegative(),
  photos: z.array(PublicPhotoSchema),
  nextCursor: z.string().min(1).nullable(),
});

// Only normalize new gallery writes. Reads and cursors retain the stored text.
const GalleryStartSchema = IsoDateTimeSchema.refine(value => Number.isFinite(Date.parse(value)))
  .transform(value => new Date(value).toISOString()).pipe(IsoDateTimeSchema);
const GalleryTimeZoneSchema = z.string().trim().min(1).max(100).refine(supportsGalleryTimeZone);

export const CreateEventRequestSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: SlugSchema.optional(),
  description: z.string().trim().max(5_000).nullable().optional(),
  service: GalleryServiceSchema.nullable().default(null),
  startsAt: GalleryStartSchema,
  timezone: GalleryTimeZoneSchema,
  visibility: EventVisibilitySchema.default('draft'),
  access: EventAccessSchema.default('protected'),
  password: z.string().min(8).max(200).optional(),
  allowDownloads: z.boolean().default(false),
  faceSearchEnabled: z.boolean().default(false),
  nearbySearchEnabled: z.boolean().default(false),
  showPhotoMetadata: z.boolean().default(false),
  retouchSelectionEnabled: z.boolean().default(true),
  showOnGalleryPage: z.boolean().optional(),
  keepOriginals: z.boolean().default(false),
  retentionDays: z.number().int().positive().nullable().default(null),
}).superRefine((value, context) => {
  if (value.access === 'protected' && !value.password) {
    context.addIssue({ code: 'custom', message: 'password is required for protected events', path: ['password'] });
  }
  if (value.nearbySearchEnabled && !value.faceSearchEnabled) {
    context.addIssue({ code: 'custom', message: 'nearby search requires face search', path: ['nearbySearchEnabled'] });
  }
  if (value.keepOriginals && !value.allowDownloads) {
    context.addIssue({ code: 'custom', message: 'original delivery requires downloads', path: ['keepOriginals'] });
  }
}).transform((value) => ({
  ...value, showOnGalleryPage: value.showOnGalleryPage ?? galleryListingDefault(value.access),
}));

export const UpdateEventRequestSchema = z.object({
  expectedRevision: z.number().int().nonnegative().optional(),
  coverPhotoId: IdSchema.nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(5_000).nullable().optional(),
  service: GalleryServiceSchema.nullable().optional(),
  startsAt: GalleryStartSchema.optional(),
  timezone: GalleryTimeZoneSchema.optional(),
  access: EventAccessSchema.optional(),
  password: z.string().min(8).max(200).optional(),
  allowDownloads: z.boolean().optional(),
  faceSearchEnabled: z.boolean().optional(),
  nearbySearchEnabled: z.boolean().optional(),
  showPhotoMetadata: z.boolean().optional(),
  retouchSelectionEnabled: z.boolean().optional(),
  showOnGalleryPage: z.boolean().optional(),
  keepOriginals: z.boolean().optional(),
  retentionDays: z.number().int().positive().nullable().optional(),
}).strict().refine((value) => Object.keys(value).some(key => key !== 'expectedRevision'), {
  message: 'at least one field is required',
});

export const DeleteGalleryRequestSchema = z.object({
  confirmation: z.string().min(1).max(160),
}).strict();

export const DeleteGalleryResponseSchema = z.object({
  deletionQueued: z.literal(true),
});

export const AdminOriginalsStatusSchema = z.object({
  cancelledImportIds: z.array(IdSchema).optional(),
  count: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  activeImports: z.number().int().nonnegative(),
  cleanupState: z.enum(['idle', 'pending', 'running', 'failed']),
});

export const UnlockEventRequestSchema = z.object({
  password: z.string().min(1).max(200),
  turnstileToken: z.string().min(1).max(2_048),
});

export const UnlockEventResponseSchema = z.object({ unlocked: z.literal(true) });

export const PhotoListQuerySchema = z.object({
  cursor: z.string().min(1).max(2_048).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});

export type PublicEvent = z.infer<typeof PublicEventSchema>;
export type ProtectedGalleryPreview = z.infer<typeof ProtectedGalleryPreviewSchema>;
export type PublicPhoto = z.infer<typeof PublicPhotoSchema>;
export type AdminFavoritePhoto = z.infer<typeof AdminFavoritePhotoSchema>;
export type CreateEventRequest = z.infer<typeof CreateEventRequestSchema>;
export type UpdateEventRequest = z.infer<typeof UpdateEventRequestSchema>;
