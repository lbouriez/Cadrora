# ADR-088 · Editable mobile framing and contact wording

Implemented locally for review and owner qualification before release. Extends ADR-044, ADR-047 and ADR-077.

## Decision

A session can inherit its default focal point, select a phone preset or use a pair of integer percentages. A fine adjustment uses the same two coordinates in the phone preview, the small preview image and the final image. Only the cropped axis moves. The assets, image revision and desktop focal point are unchanged. The shared full-bleed renderer measures the greater of the frame width and the width necessary to cover its height. It describes that width in CSS pixels and leaves density selection to the browser. The source image still sets the maximum available detail.

The public notice, contact introduction and email button label each have an optional French and English value. Owners keep the existing visibility switch for the notice. They can clear a translation to use the standard wording or leave the email button label blank to omit the extra action. The action uses the existing email address and the same verified session context as the ordinary email link.

Migration 065 stores these settings in separate columns. This preserves strict historical copy documents. A fine adjustment participates in revision checks. An omitted property keeps the stored value. An explicit preset clears the previous fine adjustment. Format 1 clients read a preset or its inherited fallback and the standard contact wording. A legacy settings update omitting the new property preserves the translations.

## Updating the existing Atelier installation

Migration 066 applies the same edits a studio owner can make in Settings and Sessions. It checks the existing studio identity, each original localized value and the Home placement. A focal point also requires the same published image revision and original framing. The notice must be enabled and its custom copy untouched. A fresh profile does not receive this content. The migration leaves dates, packages, prices, durations, private addresses, map coordinates and photo files alone. Family pricing and duration remain the photographer’s decision.

The profile theme controls spacing and contrast for the whole layout. It reads the actual heights of the header, footer and privacy options. The theme contains no per-session coordinates, wording or media identifiers. Designers can adjust typography and scrims without deciding how a photographer frames a particular image.

## Verification

Apply 065 and 066 to a staging copy and verify both languages and both API formats. Compare an unrelated owner, changed translations, a replaced photo, a new focal point and a hidden session. Save another edit in the admin and reapply the guarded migration in a disposable copy. Check every action with privacy controls present and dismissed at narrow portrait sizes. Verify the selected resource against the covered frame size. An editor with a stale revision must refresh or reconcile its draft. Never re-run the SQL to publish future copy changes.
