# ADR-086 · Shareable session details and stable package enquiries

Implemented locally for human review before release. Extends ADR-054, ADR-055, ADR-074 and ADR-077.

## Visitor navigation

Home and Sessions accept one validated `session` parameter. Each page matches it against its own visible cards. Opening the dialog adds one history entry. Arrows and pagination change slides without adding entries. Back from Contact restores the session, including its slide. Escape or Close returns to the previous in-page entry when available. For a direct link, closing replaces the current URL, retaining the other query parameters and fragment. The matching trigger regains focus. A removed or hidden session cannot open a different dialog.

On small screens the title and scrolling content occupy separate rows. Keyboard focus reveals the complete package when it fits and keeps the action visible when it does not. The accessible link name starts with the exact translated action, including the showcase variant, and adds the owner’s package name. A light and dark outline inside the uncovered photograph marks slider focus. Switching to reduced motion settles the current transition, clears parallax and removes dot transitions. The active dot remains larger.

## Package identity

A position can designate another package after a reorder. Migration 069 assigns an opaque 32-character lowercase hexadecimal ID to each existing pair of translations. It stores the ordered IDs in a separate `site_services.tariff_ids` column. It leaves `copy_json`, edit revisions, media and placement unchanged. New sessions and older archive imports receive IDs on insert. Restored IDs are retained.

A service response includes `copy.<language>.tariffs[].id` only when both `X-Cadrora-Format: 2` and `X-Cadrora-Tariff-Ids: 1` are present. Both request headers participate in `Vary`. An HTML marker tells the early catalog request whether the client understands IDs. The original response and the earlier format 2 response both keep their strict package shape.

The editor moves both translations together. PATCH carries the surviving IDs with the changed rows. A new package has no ID until saved. The Worker checks existing IDs against the current session, rejects duplicates and mismatched translations, then stores the copy without IDs. The same revision-guarded update writes the ID list with a fresh write marker. That marker distinguishes a deliberate rename from an older Worker updating only the JSON. A list submitted without identifiers receives fresh IDs. An older Worker changing an untracked package list also retires its old IDs through a trigger. Unrelated edits preserve the mapping. Reset clears it.

This updates the package-list rule in ADR-074. On a fresh read or a stale PATCH, the editor matches packages by ID across both translations. An edit to a name, price or summary follows a move. Non-overlapping changes, including additions and removals, are preserved. Conflicting edits to a field, incompatible orders or more than eight combined packages require a choice and a separate save. Without IDs, conflicting lists require an explicit choice of the entire bilingual list.

A removal wins over an unchanged row or a move alone. If one editor removes a package that another edits, the studio must choose. Keeping an edit to a package already removed on the server creates a new package on save. Its retired ID never returns in the PATCH. A new package with the same name remains independent.

Contact checks `session` and `tariff` against the current public catalog. Only a unique match can add the localized package name to the page and email subject. A removed, repeated, malformed or old numeric reference asks visitors to specify the package themselves. A missing session leaves direct contact available. No automatic message, appointment or payment follows a link.

For a previous Worker that returns no IDs, a new public client can fingerprint the exact bilingual copy and session with the browser’s SHA-256 implementation, retaining 128 bits for the link. The fallback survives reordering. Changed copy, absent browser support or an ambiguous match requires confirmation. Links issued with old copy fingerprints also need confirmation after the catalog starts supplying permanent IDs.

## Release checks

Apply 069 before the new Worker. Keep the added column and triggers during rollback and suspend edits on older versions. Check both historical readers and the current reader after saving a translated rename, reordering and removing a package. Inspect the stored JSON and restore a local archive. Rehearse both languages, short and enlarged screens, Tab in both directions, history, removal and motion changes during an active slide. Verify voice commands separately on a supported device.
