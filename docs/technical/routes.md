# Worker route inventory

[API guide](../api.md) · [Contracts](contracts.md#api-routes) · [Registration](../../src/server/app.ts) · [JSON error format](../../src/shared/schemas/apiError.ts)

Every explicit method and path on the Hono application is listed once, including aliases, documents, redirects and binary endpoints. Static asset fallback, implicit HEAD support, middleware and the scheduled handler have separate contracts. A dash means there is no separate input object. The handler link covers path checks, headers, status codes, binding requirements and conditional responses. Schema links give the exact Zod exports for the primary query, request and response data. A comma in the Success column separates alternative results. Successful file responses carry bytes. The JSON links describe the current representations with `X-Cadrora-Format: 2`. Unmarked requests for negotiated resources use the [older projections](../decisions/ADR-077-compatible-read-models.md).

| Access | Requirement |
| --- | --- |
| public | No session. Visibility, feature eligibility and available assets still apply. A protected preview only exposes the locked header data. |
| challenge | Authentication or unlock. A configured Turnstile check may be required. |
| gallery | An available gallery. Protected galleries require current scoped access. Additional capabilities apply to download, face and related queries. |
| grant | Current access to an available protected gallery with the requested feature enabled. |
| admin | Administrator identity. The read-only demo is limited to the [explicit allowlist](../../src/server/middleware/demoReadOnly.ts). |
| owner | Manage-capable administrator. No demo access. |

All administrative changes and guest selection changes require the same origin. Administrative and private responses are not shared-cacheable. Refer to the [privacy guide](../privacy.md) before enabling personal data processing.

Run `npm run check:routes` to compare this table with the running router definition and check the linked schemas against the [typed operation contracts](../../tests/unit/server/routeContracts.ts). The check also exercises representative requests on migrated SQLite with simulated storage. Update the row and its contract together when changing an operation. The check also runs in the full unit suite.

## Public documents and metadata

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `GET /` | public | — | HTML | [homeDocument](../../src/server/routes/homeDocument.ts) |
| `GET /fr` | public | — | HTML | [homeDocument](../../src/server/routes/homeDocument.ts) |
| `GET /fr/` | public | — | HTML | [homeDocument](../../src/server/routes/homeDocument.ts) |
| `GET /en` | public | — | HTML | [homeDocument](../../src/server/routes/homeDocument.ts) |
| `GET /en/` | public | — | HTML | [homeDocument](../../src/server/routes/homeDocument.ts) |
| `GET /about` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /about/` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /fr/about` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /fr/about/` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /en/about` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /en/about/` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /contact` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /contact/` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /privacy` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /privacy/` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /portfolio` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /portfolio/` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /services` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /services/` | public | — | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /fr/services` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /fr/services/` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /en/services` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /en/services/` | public | — | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /portfolio/:slug` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /portfolio/:slug/` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | redirect | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /fr/portfolio/:slug` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /fr/portfolio/:slug/` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /en/portfolio/:slug` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /en/portfolio/:slug/` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | HTML | [portfolioSeo](../../src/server/routes/portfolioSeo.ts) |
| `GET /robots.txt` | public | — | text | [searchIndex](../../src/server/routes/searchIndex.ts) |
| `GET /llms.txt` | public | — | text | [searchIndex](../../src/server/routes/searchIndex.ts) |
| `GET /sitemap.xml` | public | — | XML | [searchIndex](../../src/server/routes/searchIndex.ts) |

## Public content and files

The Home image endpoint accepts `source=hero` (default) or `source=first-session`. If the first featured session has that photo variant, the second option returns a non-cacheable 302 redirect to it. Otherwise the endpoint serves the Home image or its configured fallback.

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `GET /api/v1/site` | public | — | [SiteSettingsSchema](../../src/shared/schemas/site.ts) | [public/site](../../src/server/routes/public/site.ts) |
| `GET /api/v1/services` | public | — | [ServiceCardsSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `GET /home-hero-image/:variant` | public | [ServiceVariantSchema](../../src/shared/schemas/services.ts), [HomeHeroImageSourceSchema](../../src/shared/schemas/services.ts) | image, redirect | [services](../../src/server/routes/services.ts) |
| `GET /about-hero-image/:variant` | public | [ServiceVariantSchema](../../src/shared/schemas/services.ts) | image | [services](../../src/server/routes/services.ts) |
| `GET /service-media/:id/:revision/:variant` | public | [ServiceIdSchema](../../src/shared/schemas/services.ts), [ServiceVariantSchema](../../src/shared/schemas/services.ts) | image | [services](../../src/server/routes/services.ts) |
| `GET /api/v1/portfolio` | public | — | [PortfolioCollectionsSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/portfolio/categories` | public | — | [PortfolioCategoriesSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/portfolio/:slug` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | [PortfolioCollectionDetailSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/portfolio/collections/:slug` | public | [SlugSchema](../../src/shared/schemas/primitives.ts) | [PortfolioCollectionDetailSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /portfolio-media/:id/:variant` | public | [IdSchema](../../src/shared/schemas/primitives.ts), [PortfolioVariantSchema](../../src/shared/schemas/portfolio.ts) | image | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /models/:version/:filename` | public | allowlist | binary | [faceModels](../../src/server/routes/faceModels.ts) |
| `GET /media/:eventId/:photoId/:revision/:variant` | gallery | [MediaParamsSchema](../../src/shared/schemas/media.ts) | image | [media](../../src/server/routes/media.ts) |

## Guest delivery

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `GET /api/v1/galleries` | public | [PublicGalleryListQuerySchema](../../src/shared/schemas/gallery.ts) | [PublicEventListSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `GET /api/v1/galleries/:eventId/preview` | public | [IdSchema](../../src/shared/schemas/primitives.ts) | [ProtectedGalleryPreviewSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `GET /api/v1/galleries/:eventId` | gallery | [IdSchema](../../src/shared/schemas/primitives.ts) | [PublicEventSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `POST /api/v1/galleries/:eventId/unlock` | challenge | [UnlockEventRequestSchema](../../src/shared/schemas/gallery.ts) | [UnlockEventResponseSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `GET /api/v1/galleries/:eventId/photos` | gallery | [PhotoListQuerySchema](../../src/shared/schemas/gallery.ts) | [PublicPhotoPageSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `PUT /api/v1/galleries/:eventId/photos/:photoId/favorite` | grant | [PhotoFavoriteParamsSchema](../../src/shared/schemas/gallery.ts), [PhotoFavoriteRequestSchema](../../src/shared/schemas/gallery.ts) | [PhotoFavoriteResponseSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `PUT /api/v1/galleries/:eventId/photos/:photoId/retouch-selection` | grant | [PhotoFavoriteParamsSchema](../../src/shared/schemas/gallery.ts), [PhotoRetouchRequestSchema](../../src/shared/schemas/gallery.ts) | [PhotoRetouchResponseSchema](../../src/shared/schemas/gallery.ts) | [public/galleries](../../src/server/routes/public/galleries.ts) |
| `GET /api/v1/galleries/:eventId/selection` | grant | [IdSchema](../../src/shared/schemas/primitives.ts) | [SharedSelectionSchema](../../src/shared/schemas/selection.ts) | [sharedSelection](../../src/server/routes/sharedSelection.ts) |
| `PUT /api/v1/galleries/:eventId/selection` | grant | [SelectionUpdateSchema](../../src/shared/schemas/selection.ts) | [SharedSelectionSchema](../../src/shared/schemas/selection.ts) | [sharedSelection](../../src/server/routes/sharedSelection.ts) |
| `POST /api/v1/galleries/:eventId/face-search` | gallery | [FaceSearchRequestSchema](../../src/shared/schemas/face.ts) | [FaceSearchResponseSchema](../../src/shared/schemas/face.ts) | [faceSearch](../../src/server/routes/faceSearch.ts) |
| `GET /api/v1/galleries/:eventId/photos/:photoId/related` | gallery | [IdSchema](../../src/shared/schemas/primitives.ts) | [RelatedPhotosResponseSchema](../../src/shared/schemas/face.ts) | [faceSearch](../../src/server/routes/faceSearch.ts) |

## Administration and settings

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `POST /api/v1/admin/login` | challenge | [AdminLoginInputSchema](../../src/shared/schemas/auth.ts) | [AdminSessionResponseSchema](../../src/shared/schemas/auth.ts) | [admin/auth](../../src/server/routes/admin/auth.ts) |
| `POST /api/v1/admin/logout` | admin | — | 204 | [admin/auth](../../src/server/routes/admin/auth.ts) |
| `GET /api/v1/admin/session` | admin | — | [AdminSessionResponseSchema](../../src/shared/schemas/auth.ts) | [admin/auth](../../src/server/routes/admin/auth.ts) |
| `GET /api/v1/admin/site` | admin | — | [AdminSiteSettingsSchema](../../src/shared/schemas/site.ts) | [admin/site](../../src/server/routes/admin/site.ts) |
| `PATCH /api/v1/admin/site` | owner | [UpdateSiteSettingsSchema](../../src/shared/schemas/site.ts) | [AdminSiteSettingsSchema](../../src/shared/schemas/site.ts) | [admin/site](../../src/server/routes/admin/site.ts) |
| `PATCH /api/v1/admin/site/home-hero` | owner | [HomeHeroCopySchema](../../src/shared/schemas/site.ts) | [AdminSiteSettingsSchema](../../src/shared/schemas/site.ts) | [admin/site](../../src/server/routes/admin/site.ts) |
| `POST /api/v1/admin/site/home-hero/reset` | owner | — | [AdminSiteSettingsSchema](../../src/shared/schemas/site.ts) | [admin/site](../../src/server/routes/admin/site.ts) |
| `PATCH /api/v1/admin/site/about` | owner | [UpdateAboutSchema](../../src/shared/schemas/site.ts) | [AdminSiteSettingsSchema](../../src/shared/schemas/site.ts) | [admin/site](../../src/server/routes/admin/site.ts) |
| `POST /api/v1/admin/site/about/photo/reset` | owner | — | [AdminSiteSettingsSchema](../../src/shared/schemas/site.ts) | [admin/site](../../src/server/routes/admin/site.ts) |

## Gallery management

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `GET /api/v1/admin/galleries` | admin | [AdminEventListQuerySchema](../../src/shared/schemas/gallery.ts) | [AdminEventListSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `POST /api/v1/admin/galleries` | owner | [CreateEventRequestSchema](../../src/shared/schemas/gallery.ts) | [EventSchema](../../src/shared/schemas/event.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId` | admin | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminEventSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `PATCH /api/v1/admin/galleries/:eventId` | owner | [UpdateEventRequestSchema](../../src/shared/schemas/gallery.ts) | [EventSchema](../../src/shared/schemas/event.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `DELETE /api/v1/admin/galleries/:eventId` | owner | [DeleteGalleryRequestSchema](../../src/shared/schemas/gallery.ts) | [DeleteGalleryResponseSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/statistics` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [GalleryStatisticsSchema](../../src/shared/schemas/galleryStatistics.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `POST /api/v1/admin/galleries/:eventId/view` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminGalleryViewResponseSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/originals` | admin | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminOriginalsStatusSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `POST /api/v1/admin/galleries/:eventId/originals/cleanup` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminOriginalsStatusSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `POST /api/v1/admin/galleries/:eventId/originals/abandon-imports` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminOriginalsStatusSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/cover-photos` | admin | [AdminCoverPhotoQuerySchema](../../src/shared/schemas/gallery.ts) | [AdminCoverPhotosSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/cover-photos/:photoId` | admin | [IdSchema](../../src/shared/schemas/primitives.ts) | image | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/selections/lightroom` | owner | [IdSchema](../../src/shared/schemas/primitives.ts), [LightroomQuerySchema](../../src/shared/schemas/lightroom.ts) | [LightroomSnapshotSchema](../../src/shared/schemas/lightroom.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/selections` | admin | [AdminFavoritePhotosQuerySchema](../../src/shared/schemas/gallery.ts) | [AdminFavoritePhotosSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/photos/:photoId/download` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | image | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `POST /api/v1/admin/galleries/:eventId/photos/:photoId/replace` | owner | [ReplacePhotoRequestSchema](../../src/shared/schemas/gallery.ts) | [ReplacePhotoResponseSchema](../../src/shared/schemas/gallery.ts) | [admin/galleries](../../src/server/routes/admin/galleries.ts) |
| `GET /api/v1/admin/galleries/:eventId/selection` | owner | [SelectionHistoryQuerySchema](../../src/shared/schemas/selection.ts) | [SharedSelectionSchema](../../src/shared/schemas/selection.ts) | [sharedSelection](../../src/server/routes/sharedSelection.ts) |
| `PUT /api/v1/admin/galleries/:eventId/selection` | owner | [AdminSelectionUpdateSchema](../../src/shared/schemas/selection.ts) | [SharedSelectionSchema](../../src/shared/schemas/selection.ts) | [sharedSelection](../../src/server/routes/sharedSelection.ts) |
| `GET /api/v1/admin/galleries/:eventId/publication` | admin | [IdSchema](../../src/shared/schemas/primitives.ts) | [PublicationSummarySchema](../../src/shared/schemas/media.ts) | [admin/publication](../../src/server/routes/admin/publication.ts) |
| `POST /api/v1/admin/galleries/:eventId/publish` | owner | [PublishEventInputSchema](../../src/shared/schemas/media.ts) | [PublicationSummarySchema](../../src/shared/schemas/media.ts) | [admin/publication](../../src/server/routes/admin/publication.ts) |
| `PUT /api/v1/admin/galleries/:eventId/publication` | owner | [UpdatePublicationInputSchema](../../src/shared/schemas/media.ts) | [PublicationSummarySchema](../../src/shared/schemas/media.ts) | [admin/publication](../../src/server/routes/admin/publication.ts) |
| `DELETE /api/v1/admin/photos/:photoId` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | 204 | [admin/publication](../../src/server/routes/admin/publication.ts) |
| `GET /api/v1/admin/usage` | admin | — | [UsageSnapshotSchema](../../src/shared/schemas/site.ts) | [admin/publication](../../src/server/routes/admin/publication.ts) |
| `GET /api/v1/admin/galleries/:eventId/face-index` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminFaceIndexSchema](../../src/shared/schemas/face.ts) | [faceSearch](../../src/server/routes/faceSearch.ts) |
| `GET /api/v1/admin/galleries/:eventId/face-index/photos/:photoId` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | image | [faceSearch](../../src/server/routes/faceSearch.ts) |
| `POST /api/v1/admin/photos/:photoId/faces` | owner | [AdminFaceInputSchema](../../src/shared/schemas/face.ts) | [AdminFaceResultSchema](../../src/shared/schemas/face.ts) | [faceSearch](../../src/server/routes/faceSearch.ts) |
| `POST /api/v1/admin/galleries/:eventId/purge-faces` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [PurgeFacesResponseSchema](../../src/shared/schemas/face.ts) | [faceSearch](../../src/server/routes/faceSearch.ts) |

## Imports

The variant upload accepts JPEG or WebP for prepared copies. Only `original` also accepts PNG, and only when the import keeps originals. The original must match the declared source type and dimensions, allowing for an orientation swap.

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `POST /api/v1/admin/galleries/:eventId/photo-duplicates` | owner | [PhotoDuplicateCheckRequestSchema](../../src/shared/schemas/import.ts) | [PhotoDuplicateCheckResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `GET /api/v1/admin/galleries/:eventId/import-recovery` | owner | [IdSchema](../../src/shared/schemas/primitives.ts), [ImportRecoveryQuerySchema](../../src/shared/schemas/import.ts) | [ImportRecoveryResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `POST /api/v1/admin/galleries/:eventId/imports` | owner | [ImportCreateRequestSchema](../../src/shared/schemas/import.ts) | [ImportCreateResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `POST /api/v1/admin/imports/:importId/cancel` | owner | [IdSchema](../../src/shared/schemas/primitives.ts), [ImportCancelRequestSchema](../../src/shared/schemas/import.ts), [ImportCancellationSnapshotSchema](../../src/shared/schemas/import.ts) | [ImportCreateResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `POST /api/v1/admin/imports/:importId/finish` | owner | [IdSchema](../../src/shared/schemas/primitives.ts), [ImportRecoverySnapshotSchema](../../src/shared/schemas/import.ts) | [ImportCreateResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `POST /api/v1/admin/imports/:importId/photos` | owner | [ImportDeclarePhotosRequestSchema](../../src/shared/schemas/import.ts) | [ImportDeclarePhotosResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `PUT /api/v1/admin/photos/:photoId/variants/:variant` | owner | [PhotoUploadVariantSchema](../../src/shared/schemas/photo.ts), [VariantUploadHeadersSchema](../../src/shared/schemas/import.ts), bytes | [VariantUploadResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |
| `POST /api/v1/admin/photos/:photoId/finalize` | owner | [FinalizePhotoRequestSchema](../../src/shared/schemas/import.ts) | [FinalizePhotoResponseSchema](../../src/shared/schemas/import.ts) | [admin/imports](../../src/server/routes/admin/imports.ts) |

## Sessions and portfolio

For image publication the revision is a path parameter. A regular session returns a service card. The reserved Home and About owners (`home-hero` and `about-hero`) return only `{ revision }`. The image-revision operation returns `{ revision }` for all three owners.

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `GET /api/v1/admin/services` | admin | — | [AdminServiceCardsSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `POST /api/v1/admin/services` | owner | [ServiceCreateSchema](../../src/shared/schemas/services.ts) | [AdminServiceCardSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `PATCH /api/v1/admin/services/:id` | owner | [ServiceCardUpdateSchema](../../src/shared/schemas/services.ts) | [AdminServiceCardSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `POST /api/v1/admin/services/:id/reset` | owner | [ServiceIdSchema](../../src/shared/schemas/services.ts), [ServiceResetSchema](../../src/shared/schemas/services.ts) | [AdminServiceCardSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `POST /api/v1/admin/services/:id/image-revision` | owner | [ServiceIdSchema](../../src/shared/schemas/services.ts) | [ServiceImageRevisionSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `PUT /api/v1/admin/services/:id/image/:revision/:variant` | owner | [ServiceVariantSchema](../../src/shared/schemas/services.ts), [ServiceImageUploadHeadersSchema](../../src/shared/schemas/services.ts), bytes | [ServiceImageUploadResponseSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `POST /api/v1/admin/services/:id/image/:revision/publish` | owner | [ServiceIdSchema](../../src/shared/schemas/services.ts), [ServiceImageRevisionSchema](../../src/shared/schemas/services.ts) | [ServiceCardSchema](../../src/shared/schemas/services.ts), [ServiceImageRevisionSchema](../../src/shared/schemas/services.ts) | [services](../../src/server/routes/services.ts) |
| `GET /api/v1/admin/portfolio/collections` | admin | — | [AdminPortfolioCollectionsSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/admin/portfolio/categories` | admin | — | [PortfolioCategoriesSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `POST /api/v1/admin/portfolio/categories` | owner | [CreatePortfolioCategorySchema](../../src/shared/schemas/portfolio.ts) | [PortfolioCategorySchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `POST /api/v1/admin/portfolio/collections` | owner | [CreatePortfolioCollectionSchema](../../src/shared/schemas/portfolio.ts) | [AdminPortfolioCollectionDetailSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/admin/portfolio/collections/:id` | admin | [IdSchema](../../src/shared/schemas/primitives.ts) | [AdminPortfolioCollectionDetailSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `PATCH /api/v1/admin/portfolio/collections/:id` | owner | [UpdatePortfolioCollectionSchema](../../src/shared/schemas/portfolio.ts) | [AdminPortfolioCollectionDetailSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `DELETE /api/v1/admin/portfolio/collections/:id` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [DeletePortfolioItemResponseSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/admin/portfolio` | owner | — | [PortfolioItemsSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `POST /api/v1/admin/portfolio` | owner | [CreatePortfolioItemSchema](../../src/shared/schemas/portfolio.ts) | [PortfolioItemSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `PATCH /api/v1/admin/portfolio/:id` | owner | [UpdatePortfolioItemSchema](../../src/shared/schemas/portfolio.ts) | [PortfolioItemSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `PUT /api/v1/admin/portfolio/:id/image/:variant` | owner | [PortfolioVariantSchema](../../src/shared/schemas/portfolio.ts), [ServiceImageUploadHeadersSchema](../../src/shared/schemas/services.ts), bytes | [ServiceImageUploadResponseSchema](../../src/shared/schemas/services.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `POST /api/v1/admin/portfolio/:id/publish` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [PortfolioItemSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `DELETE /api/v1/admin/portfolio/:id` | owner | [IdSchema](../../src/shared/schemas/primitives.ts) | [DeletePortfolioItemResponseSchema](../../src/shared/schemas/portfolio.ts) | [portfolio](../../src/server/routes/portfolio.ts) |
| `GET /api/v1/admin/portfolio/:id/image/:variant` | admin | [IdSchema](../../src/shared/schemas/primitives.ts), [PortfolioVariantSchema](../../src/shared/schemas/portfolio.ts) | image | [portfolio](../../src/server/routes/portfolio.ts) |

## Operations

| Registered operation | Access | Input or constraints | Success | Handler |
| --- | --- | --- | --- | --- |
| `GET /api/v1/admin/maintenance/overview` | owner | [MaintenanceOverviewQuerySchema](../../src/shared/schemas/maintenance.ts) | [MaintenanceOverviewSchema](../../src/shared/schemas/maintenance.ts) | [admin/maintenance](../../src/server/routes/admin/maintenance.ts) |
| `GET /api/v1/admin/maintenance/jobs` | owner | [MaintenanceJobQuerySchema](../../src/shared/schemas/maintenance.ts) | [MaintenanceJobPageSchema](../../src/shared/schemas/maintenance.ts) | [admin/maintenance](../../src/server/routes/admin/maintenance.ts) |
| `GET /api/v1/admin/maintenance/logs` | owner | [AppLogQuerySchema](../../src/shared/schemas/maintenance.ts) | [AppLogPageSchema](../../src/shared/schemas/maintenance.ts) | [admin/maintenance](../../src/server/routes/admin/maintenance.ts) |
| `GET /api/v1/admin/diagnostics/media` | owner | [MediaDiagnosticQuerySchema](../../src/shared/schemas/mediaDiagnostics.ts) | [MediaDiagnosticPageSchema](../../src/shared/schemas/mediaDiagnostics.ts) | [admin/workerErrors](../../src/server/routes/admin/workerErrors.ts) |
| `GET /api/v1/admin/worker-errors` | owner | [WorkerErrorQuerySchema](../../src/shared/schemas/workerErrors.ts) | [WorkerErrorListSchema](../../src/shared/schemas/workerErrors.ts) | [admin/workerErrors](../../src/server/routes/admin/workerErrors.ts) |
