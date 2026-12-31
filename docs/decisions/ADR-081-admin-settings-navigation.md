# ADR-081 · Editing public settings across admin pages

Implemented locally for review. Extends ADR-062, ADR-066 and ADR-074. Human review of the optional write precondition is pending before release.

## Decision

The studio launch guide points to several editors. When the owner follows an internal link while editing general settings, offer to keep this draft in the same tab, stay, or discard only the general settings draft. History navigation retains the draft. The existing browser warning protects document reloads. The current session owns the in-memory data. Signing out or changing authority clears it.

Only editable form values enter the draft. Incoming settings refresh untouched fields, including translations. A quick return from the guide may reuse a cached read while another editor has already changed the site. A new read alone cannot guard the time between reading and writing.

The general settings form sends the exact `updatedAt` it received as `expectedUpdatedAt` in the complete PATCH. D1 compares it in the UPDATE. Every Worker write to `site_settings`, including legacy service synchronization and image changes, sets `updated_at` to the later of the D1 clock and the previous value plus one millisecond. This reuses the existing column and response shape. The separate Home, About, image and service editors retain their own write contracts.

A stale PATCH returns 409 `CATALOG_REVISION_CONFLICT` without writing. The form fetches fresh settings, compares each field with the draft and its baseline, then retries independent edits once. An overlap requires an explicit choice and a separate save. Either choice retains unrelated edits. The editor never removes the precondition on retry. Older clients may omit it and retain their former unconditional writes. Deploy the Worker before the new editor because older Workers reject unknown fields.

The admin Home section follows the active public composition. For a slideshow, the public catalog determines the phone preview and the owner edits content in Sessions. The fallback image remains available for link sharing. For a Studio introduction, the phone previews and public page share both aspect ratios and the focal point. Section links focus their legend after the settings load, below the sticky navigation.

## Verification

Exercise the guide, history, session change, independent save, phone crop and slideshow paths in English and French. Check that rejecting an undersized file never saves or clears the text draft. Use a local browser with simulated owner data and the typed API responses.

Test a cached return within 30 seconds, both choices for a competing email address and an independent change to page visibility. In migrated SQLite, interleave a write after preflight and test successive saves with a stored timestamp ahead of the clock.

The public settings form checks its own browser constraints and schema independently. An unfinished Home action or an invalid booking URL remains in its separate editor and cannot block a Contact save. Each editor still validates its own submission.
