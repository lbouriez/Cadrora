import { z } from '../zod';
import { IdSchema, IsoDateTimeSchema } from './primitives';

export const MAX_SELECTION = 200;
export const MAX_SELECTION_NOTE = 300;
export const SelectionQuotaSchema = z.number().int().min(1).max(MAX_SELECTION);
const selectionNote = z.string().trim().max(MAX_SELECTION_NOTE);
const revision = z.number().int().nonnegative();
const version = z.number().int().positive();
const fence = { revision, eventRevision: revision };

export const SelectionPhotoSchema = z.object({
  id: IdSchema,
  filename: z.string().min(1).max(512),
  revision,
  note: selectionNote,
}).strict();

export const SharedSelectionSchema = z.object({
  ...fence,
  quota: SelectionQuotaSchema.nullable(),
  // The largest quota guests can fill now. Legacy replies and receipts omit it.
  capacity: z.number().int().min(0).max(MAX_SELECTION).optional(),
  version: revision,
  submittedAt: IsoDateTimeSchema.nullable(),
  reopenedAt: IsoDateTimeSchema.nullable(),
  photos: z.array(SelectionPhotoSchema).max(MAX_SELECTION),
}).strict();

export const SelectionUpdateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('choose'), ...fence, photoId: IdSchema, selected: z.boolean() }).strict(),
  z.object({ action: z.literal('note'), ...fence, photoId: IdSchema, note: selectionNote }).strict(),
  z.object({ action: z.literal('submit'), ...fence }).strict(),
]);

export const AdminSelectionUpdateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('configure'), ...fence, quota: SelectionQuotaSchema.nullable() }).strict(),
  z.object({ action: z.literal('reopen'), ...fence }).strict(),
]);
export const SelectionHistoryQuerySchema = z.object({ version: z.coerce.number().pipe(version).optional() }).strict();

export type SharedSelection = z.infer<typeof SharedSelectionSchema>;
export type SelectionPhoto = z.infer<typeof SelectionPhotoSchema>;
export type SelectionUpdate = z.infer<typeof SelectionUpdateSchema>;
export type AdminSelectionUpdate = z.infer<typeof AdminSelectionUpdateSchema>;
