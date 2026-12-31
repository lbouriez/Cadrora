import { z } from '../zod';

import { IdSchema, SlugSchema } from './primitives';
import { ServiceVariantSchema } from './services';

export const PortfolioCategorySchema = z.object({
  id: IdSchema,
  copy: z.object({ fr: z.string().trim().min(1).max(120), en: z.string().trim().min(1).max(120) }).strict(),
}).strict();
export const PortfolioCategoriesSchema = z.array(PortfolioCategorySchema).max(100);
export const CreatePortfolioCategorySchema = PortfolioCategorySchema.pick({ copy: true });
export type PortfolioCategory = z.infer<typeof PortfolioCategorySchema>;

export const PortfolioImageSourceSchema = z.object({
  url: z.string().startsWith('/portfolio-media/'),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
}).strict();

export const PortfolioAltSchema = z.object({
  fr: z.string().min(1).max(200),
  en: z.string().min(1).max(200),
}).strict();

export const PortfolioItemSchema = z.object({
  id: IdSchema,
  collectionId: IdSchema,
  alt: PortfolioAltSchema,
  sortOrder: z.number().int().nonnegative(),
  state: z.enum(['pending', 'published']),
  imageSources: z.array(PortfolioImageSourceSchema).max(4),
}).strict();

export const PortfolioItemsSchema = z.array(PortfolioItemSchema).max(200);
export const CreatePortfolioItemSchema = z.object({
  collectionId: IdSchema,
  alt: PortfolioAltSchema,
}).strict();
export const UpdatePortfolioItemSchema = z.object({
  alt: PortfolioAltSchema,
  sortOrder: z.number().int().nonnegative(),
}).strict();
export const PortfolioVariantSchema = ServiceVariantSchema;
export const DeletePortfolioItemResponseSchema = z.object({ deleted: z.literal(true) }).strict();

export const PortfolioCollectionCopySchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2_000),
}).strict();
export const PortfolioCollectionTextSchema = z.object({
  fr: PortfolioCollectionCopySchema,
  en: PortfolioCollectionCopySchema,
}).strict();
export const PortfolioCollectionSchema = z.object({
  id: IdSchema,
  slug: SlugSchema,
  categoryId: IdSchema,
  copy: PortfolioCollectionTextSchema,
  sortOrder: z.number().int().nonnegative(),
  published: z.boolean(),
  coverPhotoId: IdSchema.nullable(),
  coverSources: z.array(PortfolioImageSourceSchema).max(4),
  photoCount: z.number().int().nonnegative(),
}).strict();
export const PortfolioCollectionsSchema = z.array(PortfolioCollectionSchema).max(100);
export const PortfolioSitemapRowsSchema = z.array(z.object({ slug: SlugSchema }).strict()).max(100);
export const PortfolioCollectionDetailSchema = PortfolioCollectionSchema.extend({
  photos: PortfolioItemsSchema,
}).strict();
export const CreatePortfolioCollectionSchema = z.object({
  slug: SlugSchema,
  categoryId: IdSchema,
  copy: PortfolioCollectionTextSchema,
}).strict();
const revision = z.number().int().positive();
export const AdminPortfolioCollectionsSchema = z.array(PortfolioCollectionSchema.extend({ revision })).max(100);
export const AdminPortfolioCollectionDetailSchema = PortfolioCollectionDetailSchema.extend({ revision });
export type AdminPortfolioCollectionDetail = z.infer<typeof AdminPortfolioCollectionDetailSchema>;

const copyChanges = PortfolioCollectionCopySchema.partial().refine(value => Object.keys(value).length > 0);
export const UpdatePortfolioCollectionSchema = CreatePortfolioCollectionSchema.partial().extend({
  expectedRevision: revision,
  copy: z.object({ fr: copyChanges.optional(), en: copyChanges.optional() }).strict()
    .refine(value => value.fr || value.en).optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  published: z.boolean().optional(),
  coverPhotoId: IdSchema.nullable().optional(),
}).strict().refine(value => Object.keys(value).length > 1);
export type PortfolioItem = z.infer<typeof PortfolioItemSchema>;
export type PortfolioCollection = z.infer<typeof PortfolioCollectionSchema>;
export type PortfolioCollectionDetail = z.infer<typeof PortfolioCollectionDetailSchema>;
