import { AdminEventListSchema, AdminEventSchema, ProtectedGalleryPreviewSchema, PublicEventListSchema, PublicEventSchema } from './gallery';
import { PortfolioCollectionDetailSchema, PortfolioCollectionSchema } from './portfolio';
import { SharedSelectionSchema } from './selection';
import { MAX_SERVICE_TARIFFS, ServiceCardSchema, ServiceCopyLanguageSchema, ServiceCopySchema, ServiceTariffSchema } from './services';

/** Historical read models. Input has already passed the current, stricter
 * response validation. Strip additions only at the specific level concerned. */
const previousLanguage = ServiceCopyLanguageSchema.extend({
  tariffs: ServiceTariffSchema.strip().array().max(MAX_SERVICE_TARIFFS).optional(),
});
export const PreviousCard = ServiceCardSchema.omit({ bookingUrl: true, mobilePhotoFocus: true }).extend({
  copy: ServiceCopySchema.extend({ fr: previousLanguage, en: previousLanguage }).nullable(),
}).strip();
export const PreviousCards = PreviousCard.array();
export const PreviousCollection = PortfolioCollectionDetailSchema.strip();
export const PreviousCollections = PortfolioCollectionSchema.strip().array();
export const PreviousPreview = ProtectedGalleryPreviewSchema.omit({ accessEndsAt: true, sessionDate: true }).strip();
export const PreviousSelection = SharedSelectionSchema.omit({ capacity: true }).strip();
export const PreviousGallery = PublicEventSchema.omit({
  accessEndsAt: true, faceSearchExpiresAt: true,
}).strip().transform(({ selectionQuota, ...event }) => ({
  ...event,
  // The original client only knows the individual toggle. A shared board
  // requires its own revision and confirmation, so never advertise that toggle.
  retouchSelectionEnabled: event.retouchSelectionEnabled && selectionQuota === undefined,
}));
export const PreviousGalleries = PublicEventListSchema.extend({
  events: PreviousGallery.array(), protectedGalleries: PreviousPreview.array(),
});
export const PreviousAdminGallery = AdminEventSchema.omit({ faceSearchAvailable: true, selectionQuota: true }).strip();
export const PreviousAdminGalleries = AdminEventListSchema.omit({ faceSearchAvailable: true })
  .extend({ events: PreviousAdminGallery.array() }).strip();
