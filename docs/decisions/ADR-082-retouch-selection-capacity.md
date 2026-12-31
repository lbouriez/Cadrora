# ADR-082 · Show when a retouch quota needs more photos

Implemented for R49. The optional response field requires human review before release. This extends [ADR-063](ADR-063-shared-retouch-handoff.md) and [ADR-077](ADR-077-compatible-read-models.md).

## Decision

The studio can set an exact quota of 1–200 before finishing a delivery. On an open list, D1 calculates the largest quota guests can fill from the currently published photos in ordinary imports. The query uses the same gallery and publication rules as the mosaic and stops after 200 eligible photos. Pending uploads, unpublished additions, replacements in staging and withdrawn photos do not contribute. Guests may have loaded only part of the gallery.

For both the owner and guests, successful GET and PUT responses from the singular selection route include optional `capacity` when the request specifies `X-Cadrora-Format: 2`. The browser accepts its absence during upgrades. Unmarked requests retain the previous strict shape. Submitted lists and historical receipts omit the field. Reopening reads current choices and capacity again. No migration is needed.

The editor suggests 12 within this capacity, raising the suggestion for existing choices within the supported range. With no published photos or no known capacity, it leaves a new quota blank. Saving a larger valid quota is intentional. The editor warns before saving, and guests see why they must wait. Refreshing after publication or withdrawal updates these messages. Only the owner changes the quota. No choice is silently removed to fit a smaller quota.

The minimum quota covers all current choices, with a lower bound of one. In open selection the board omits the photo list, so the editor reads the gallery’s uncapped retouch count. Above 200 choices it replaces the form with instructions to reduce the selection and refresh. The refresh action reloads both the gallery count and the board. Once a quota is active, the board’s list supplies the minimum.

The Worker still checks the current grant, origin, access deadline, list revision, gallery revision and exact count. It counts only eligible choices when submitting and snapshots those same photos. Capacity is advisory and never accepted as input. A rejected submission returns 409 without advancing either revision.

## Checks

Run `tests/unit/server/sharedSelection.test.ts` and `npm run test:selection`. Cover both response formats, three photos with a quota of twelve, publication and withdrawal while the board is open, reopening, and the exact contents of earlier receipts. The browser check uses local bindings, synthetic photos, French and English, and desktop and phone viewports.
