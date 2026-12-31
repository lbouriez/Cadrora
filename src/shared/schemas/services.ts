import { z } from '../zod';
import { MAX_SITE_SERVICES } from '../constants';

export const MAX_SERVICE_DESCRIPTION_LENGTH = 1000;
export const MAX_SERVICE_INCLUSIONS = 8;
export const MAX_SERVICE_TARIFFS = 8;
export const ServiceTariffSchema = z.object({
  name: z.string().trim().min(1).max(120),
  price: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(600),
}).strict();

export const ServiceIdSchema = z.string().regex(/^(?:[a-z][a-z0-9-]{0,63}|[0-9a-f]{8}-[0-9a-f-]{27,})$/u);
export const ServiceTariffIdSchema = z.string().regex(/^[a-f0-9]{32}$/u);
export const ServiceTariffIdsSchema = z.object({
  ids: z.array(ServiceTariffIdSchema).max(MAX_SERVICE_TARIFFS).refine(ids => new Set(ids).size === ids.length),
  write: z.string().optional(),
}).strict();
export const ServiceVariantSchema = z.enum(['preview', 'small', 'medium', 'large']);
export const HomeHeroImageSourceSchema = z.enum(['hero', 'first-session']).default('hero');
export const ServicePhotoFocusSchema = z.object({
  x: z.number().int().min(0).max(100),
  y: z.number().int().min(0).max(100),
}).strict();
export type ServicePhotoFocus = z.infer<typeof ServicePhotoFocusSchema>;
const mobilePhotoFocus = ServicePhotoFocusSchema.nullable().optional();
export const ServicePhotoAlignmentSchema = z.enum(['left', 'center', 'right', 'top', 'bottom']);
export const ServiceCopyLanguageSchema = z.object({
  title: z.string().min(1).max(120),
  shortDescription: z.string().min(1).max(180),
  description: z.string().min(1).max(MAX_SERVICE_DESCRIPTION_LENGTH),
  points: z.array(z.string().min(1).max(200)).max(MAX_SERVICE_INCLUSIONS),
  duration: z.string().max(120).optional(),
  priceRange: z.string().max(160).optional(),
  details: z.string().max(2000).optional(),
  tariffs: z.array(ServiceTariffSchema).max(MAX_SERVICE_TARIFFS).optional(),
  goodToKnow: z.string().max(1000).optional(),
}).strict();
export const ServiceCopySchema = z.object({ fr: ServiceCopyLanguageSchema, en: ServiceCopyLanguageSchema }).strict();
// IDs travel with each translated row only for readers that opt in. The
// stored copy and the create payload retain the original strict contract.
const catalogLanguage = ServiceCopyLanguageSchema.extend({
  tariffs: z.array(ServiceTariffSchema.extend({ id: ServiceTariffIdSchema.optional() })).max(MAX_SERVICE_TARIFFS).optional(),
});
export const CatalogCopySchema = z.object({ fr: catalogLanguage, en: catalogLanguage }).strict();

/** Only a user-initiated link. The Worker never fetches the destination. */
export const ServiceBookingUrlSchema = z.string().trim().max(2048).refine(value => {
  if (!/^https:\/\/[a-z0-9]/iu.test(value) || /[\s\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      && url.hostname.includes('.') && !url.hostname.endsWith('.');
  } catch { return false; }
});
const bookingUrl = ServiceBookingUrlSchema.nullable().optional();
export const ServiceCreateSchema = ServiceCopySchema.extend({ bookingUrl });
export const ServiceImageSourceSchema = z.object({ url: z.string().startsWith('/service-media/'), width: z.number().int().positive(), height: z.number().int().positive() }).strict();
export const ServiceCardSchema = z.object({
  id: ServiceIdSchema,
  bookingUrl,
  isBuiltin: z.boolean(),
  sortOrder: z.number().int().nonnegative(),
  enabled: z.boolean(),
  showOnHome: z.boolean(),
  copy: CatalogCopySchema.nullable(),
  imageRevision: z.number().int().positive().nullable(),
  imageSources: z.array(ServiceImageSourceSchema),
  photoAlignment: ServicePhotoAlignmentSchema.default('center'),
  mobilePhotoAlignment: ServicePhotoAlignmentSchema.nullable().default(null),
  mobilePhotoFocus,
}).strict();
export const ServiceCardsSchema = z.array(ServiceCardSchema).max(MAX_SITE_SERVICES);
const revision = z.number().int().positive();
export const AdminServiceCardSchema = ServiceCardSchema.extend({ revision });
export const AdminServiceCardsSchema = z.array(AdminServiceCardSchema).max(MAX_SITE_SERVICES);
export type AdminServiceCard = z.infer<typeof AdminServiceCardSchema>;

const copyChanges = catalogLanguage.partial().refine(value => Object.keys(value).length > 0);
export const ServiceResetSchema = z.object({ expectedRevision: revision }).strict();
export const ServiceCardUpdateSchema = ServiceResetSchema.extend({
  bookingUrl,
  enabled: z.boolean().optional(),
  showOnHome: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(MAX_SITE_SERVICES - 1).optional(),
  swapWith: ServiceResetSchema.extend({ id: ServiceIdSchema }).optional(),
  copy: z.object({ fr: copyChanges.optional(), en: copyChanges.optional() }).strict()
    .refine(value => value.fr || value.en).nullable().optional(),
  photoAlignment: ServicePhotoAlignmentSchema.optional(),
  mobilePhotoAlignment: ServicePhotoAlignmentSchema.nullable().optional(),
  mobilePhotoFocus,
}).strict().refine(value => value.swapWith ? Object.keys(value).length === 2 : Object.keys(value).length > 1)
  .refine(value => !value.mobilePhotoAlignment || !value.mobilePhotoFocus);
export const ServiceImageUploadHeadersSchema = z.object({
  byteSize: z.coerce.number().int().min(1).max(8_000_000),
  checksumSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  contentType: z.enum(['image/jpeg', 'image/webp']),
  width: z.coerce.number().int().min(1).max(4000),
  height: z.coerce.number().int().min(1).max(8000),
}).strict();
export const ServiceImageRevisionSchema = z.object({ revision: z.number().int().positive() }).strict();
export const ServiceImageUploadResponseSchema = z.object({ variant: ServiceVariantSchema }).strict();
export type ServiceCard = z.infer<typeof ServiceCardSchema>;
export type ServicePhotoAlignment = z.infer<typeof ServicePhotoAlignmentSchema>;
export type ServiceCopy = z.infer<typeof CatalogCopySchema>;
export type ServiceVariant = z.infer<typeof ServiceVariantSchema>;
