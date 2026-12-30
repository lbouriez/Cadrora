import { z } from '../zod';

import { EventVisibilitySchema } from './event';
import { IdSchema, IsoDateTimeSchema } from './primitives';

export const MediaParamsSchema = z.object({
  eventId: IdSchema,
  photoId: IdSchema,
  revision: z.coerce.number().int().nonnegative(),
  variant: z.enum(['thumb', 'small', 'medium', 'large', 'download', 'original']),
});

export const PublishEventInputSchema = z.object({
  visibility: EventVisibilitySchema.extract(['published', 'unlisted']),
}).strict();

export const PublicationStateSchema = z.enum(['published', 'unlisted', 'offline']);

export const UpdatePublicationInputSchema = z.object({
  state: PublicationStateSchema,
  // The explicit additions action must never restore an offline gallery or
  // change its visibility when another browser has edited the gallery.
  additions: z.object({
    revision: z.number().int().nonnegative().optional(),
    totalPhotos: z.number().int().positive(),
    publishedPhotos: z.number().int().nonnegative(),
  }).strict().optional(),
}).strict().refine(({ state, additions }) => !additions
  || (state !== 'offline' && additions.totalPhotos > additions.publishedPhotos));

export const PublicationSummarySchema = z.object({
  eventId: IdSchema,
  accessEndsAt: IsoDateTimeSchema.optional(),
  revision: z.number().int().nonnegative().optional(),
  totalPhotos: z.number().int().nonnegative(),
  readyPhotos: z.number().int().nonnegative(),
  publishedPhotos: z.number().int().nonnegative(),
  indexingPhotos: z.number().int().nonnegative(),
  publishedAt: IsoDateTimeSchema.nullable(),
  visibility: EventVisibilitySchema,
  offlineAt: IsoDateTimeSchema.nullable(),
});

export type MediaParams = z.infer<typeof MediaParamsSchema>;
export type PublicationSummary = z.infer<typeof PublicationSummarySchema>;
export type PublishEventInput = z.infer<typeof PublishEventInputSchema>;
export type PublicationState = z.infer<typeof PublicationStateSchema>;
export type UpdatePublicationInput = z.infer<typeof UpdatePublicationInputSchema>;
