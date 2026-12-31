# ADR-077 · Keep mixed-version readers usable

Implemented locally for review before release. This extends the read contracts of ADR-028, ADR-030, ADR-055, ADR-058 and ADR-067.

## Decision

A current browser sends `X-Cadrora-Format: 2` when requesting a negotiated JSON resource. Unmarked requests receive the original read model. The header has no bearing on authorization, expiry, quota enforcement or cache privacy. The server validates the full DTO, then selects a narrower projection for legacy readers and sets `Vary: X-Cadrora-Format`. Event entity tags also distinguish the two representations. An HTML marker opts the early metadata script and the embedded Home snapshot into the same format as the app.

The original shape keeps the photographer’s catalog, placements, photos, links to sessions, title and language. It omits newer options the old reader rejects, including the external booking URL, editing revisions, access deadlines, selection quota, search capability and the phone crop of the Home introduction. Readers that require these fields must opt in. A protected gallery using a shared quota hides the obsolete individual selection control from the old interface. The current interface still shows the shared board. Access checks and the refusal of obsolete writes apply to both. A tab without the correct edit revision cannot update a collection or session by resending an old form. Reload it before editing.

## Persisted Home introduction

Migration 061 separates the mobile alignment and the set of direct gallery buttons from `home_hero_copy`. Saving and resetting the introduction update all three fields together. A pre-upgrade backup or a competing older Worker can still supply an embedded mobile alignment. D1 normalizes it on insert and update. The existing strict JSON document remains readable, including once the owner chooses the centre explicitly.

The Home editor exposes `#demo` for the section and `#demo-gallery` for the direct shortcut. Only the previous, exact bilingual default shortcut is promoted by migration 061. Edited section anchors stay as they were. The owner can select the shortcut explicitly in either language. A reader without this option reaches the demonstration section. Changing labels never changes an explicit target.

## Catalog outage

Only the product showcase uses its compiled example sessions when a catalog request fails. A photographer’s site retains the introduction and available contact paths. A successful empty list stays empty. A failed background refresh retains the last validated cards in memory. The legacy list of enabled service keys cannot reconstruct custom sessions, placement or removals.

## Checks

Exercise both response shapes against one migrated database, including the protected preview before and at expiry. Test the previous server against a copy after a phone crop is saved. Check successful empty, failed and delayed catalog reads on both photographer layouts. Test direct and section links after editing each translation.
