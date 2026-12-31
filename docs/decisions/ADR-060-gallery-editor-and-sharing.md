# ADR-060 · Gallery editor and sharing

Accepted on 2026-12-31 for G05, A05 and A09.

## Directory listing

New protected galleries default to hidden in both the browser and the API.
Public galleries default to listed. An explicit choice takes precedence.
A switch from public access to a password resets the listing unless the owner
explicitly requests it. Existing protected rows keep their setting. A new
protected draft without listing starts with the unlisted publication choice.

Directory inclusion requires an active site directory, a published gallery,
the gallery listing switch and active visitor access. Any working link to a
protected gallery discloses the saved title, date and description. The owner
sees those fields next to the link in both the settings and import workspaces.
The preview uses the same localized copy as the public password form.
No owner grant or private cover is requested by this preview.

## Editing

The dashboard and settings share one editor and one payload builder. The draft
key follows the gallery ID across cover and publication updates. The cover is
saved separately and is absent from a settings write. Non-secret inputs stay in
the current tab through the admin draft mechanism. Passwords remain only in
the mounted form and clear on save or unmount. Explicit logout clears drafts.

## Removing one photo

Gallery cover settings offer a separate delete mode with a thumbnail,
filename, cover warning and explicit confirmation. The existing owner DELETE
accepts ordinary photos from completed imports. Active replacements and
indexing leases prevent removal. In one D1 batch the photo becomes inaccessible,
the cover clears if needed, the gallery revision advances and a cleanup job
records the gallery and photo IDs. The first cover page returns optional
`cleanup` counts for pending (including running), failed and completed deletions.
A completion count means the Worker has processed provider deletes and removed
the stored references. Prior downloads remain outside its control.

## Verification

The editor tests exercise creation defaults, listing choices, preview before
copying, a separate cover write, saving the edited title and clearing a draft.
The lifecycle tests check anonymous directory omission, an available preview,
a locked photo set and deliberate listing through the API.

Photo deletion tests exercise authorization, cancellation, cover removal,
blocked reads, provider cleanup and job state using migrated SQLite plus
simulated storage and vector services.
