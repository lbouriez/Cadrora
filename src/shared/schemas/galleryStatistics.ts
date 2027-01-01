import { z } from '../zod';
import { IdSchema, IsoDateTimeSchema, SlugSchema } from './primitives';
import { SelectionQuotaSchema } from './selection';

export const activityDays = 90;
const count = z.number().int().nonnegative();
export const GalleryStatisticsSchema = z.object({
  id: IdSchema,
  title: z.string().min(1),
  slug: SlugSchema,
  asOf: IsoDateTimeSchema,
  published: count,
  selection: z.object({
    enabled: z.boolean(),
    favorites: count,
    retouch: count,
    quota: SelectionQuotaSchema.nullable(),
    submittedAt: IsoDateTimeSchema.nullable(),
    version: count,
  }).strict().nullable(),
  days: z.array(z.object({
    day: z.iso.date(),
    opens: count,
    downloads: count,
    originals: count,
    bytes: count,
  }).strict().refine(row => row.originals <= row.downloads)).max(activityDays),
}).strict();

export type GalleryStatistics = z.infer<typeof GalleryStatisticsSchema>;
