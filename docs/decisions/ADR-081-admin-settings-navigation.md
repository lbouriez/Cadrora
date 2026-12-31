# ADR-081 · Editing public settings across admin pages

Implemented locally for review. Extends ADR-062 and ADR-066 without changing the API or adding storage.

## Decision

The studio launch guide points to several editors. When the owner follows an internal link while editing general settings, offer to keep this draft in the same tab, stay, or discard only the general settings draft. History navigation retains the draft. The existing browser warning protects document reloads. The current session owns the in-memory data. Signing out or changing authority clears it.

Only editable form values enter the draft. Incoming settings refresh untouched fields, including translations. A conflict on an edited field requires an explicit choice before saving. The main settings request retains its current whole-form contract. It lacks an atomic revision check, so a simultaneous write after the last read remains possible. No changes to the independent catalog, image and introduction saves are required.

The admin Home section follows the active public composition. For a slideshow, the public catalog determines the phone preview and the owner edits content in Sessions. The fallback image remains available for link sharing. For a Studio introduction, the phone previews and public page share both aspect ratios and the focal point. Section links focus their legend after the settings load, below the sticky navigation.

## Verification

Exercise the guide, history, session change, independent save, phone crop and slideshow paths in English and French. Check that rejecting an undersized file never saves or clears the text draft. Use a local browser with simulated owner data and the typed API responses.
