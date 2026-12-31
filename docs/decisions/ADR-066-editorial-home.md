# ADR-066 — Product and Studio home pages

Accepted for the Cadrora review implementation.

## Decision

The editorial shell offers two profile-selected compositions. A product homepage introduces the service, a public demonstration, a photographer’s read-only view, illustrative site examples, hosting and setup. The Studio homepage is a photographer’s website and excludes sales copy for Cadrora. The Atelier profile retains its independent slide presentation. An owner’s saved hero text, photo and explicit button list continue to take precedence.

The link to the demonstration requires the compiled showcase and the public gallery directory. In the published public example, a local read-only panel uses filenames and display images from that same gallery. Its lists are labelled fictional. It never reads a private selection or admin API, transmits browser favorites or enables an authenticated action. The password-protected sample and the existing read-only admin remain separate experiences.

The editorial hero uses a split frame on wide screens. Both the asset hint and the final image use the responsive sizes from `homeHeroPhoto.ts`. This updates the former full-width sizing of ADR-056 and preserves every owner lookup and fallback rule. On phones the photo sits above the heading. Editorial privacy choices follow the footer in document flow. Analytics remain inactive until opt-in. The optional translated construction notice has a stable slot on interior pages.

Home previews three example sessions in catalog order when the Sessions page is available. The full catalog remains reachable. Owner-written, Home-only or individually illustrated sessions keep the owner’s entire Home selection. The Sessions switch and the independent placement fields of ADR-047 remain authoritative.

## Verification

The public browser suite covers bilingual product navigation, a direct gallery visit, private-delivery examples, short screens, focus, consent and delayed owner data. Its isolated D1 database contains the same collection as the browser fixture before the document request. API-only tests explicitly simulate failure of the optional Home snapshot. Separate optimized document tests exercise native responsive preload reuse. No conversion, comprehension or sales rate can be inferred from automated checks.

## Studio availability and owner controls

The public Studio profile derives available destinations from validated public settings, the public session catalog, populated published collections and the visible directory. Failed optional lists do not block the page. Owner contact details come from public fields only. An empty saved value suppresses a compiled default. With no email address or telephone number, contact calls to action, supporting instructions and invitation links are omitted. The direct Contact route still renders available public information. An explicitly configured booking URL remains independent of direct contact.

New, untouched Studio installations set the existing Home flags for Weddings, Family and Portraits in the initial SQL. Every subsequent owner selection, including more than three cards, remains authoritative. The demo preview and compiled examples cap applies only to the product example or a missing catalog with an enabled Sessions page. No database column or fixed owner limit was added. A visible collection appears before sessions. About remains text-only until the first portrait is published.

The optional `mobilePhotoAlignment` field uses the existing session focal point enum in the strict Home introduction JSON. It applies at 54 rem and below. Current and legacy copies without the field continue to render. Its editor previews the phone crop before saving. Photo revisions and desktop rendering are independent of phone alignment. The launch checklist links to existing site settings and editors, including language previews. It never publishes automatically.
