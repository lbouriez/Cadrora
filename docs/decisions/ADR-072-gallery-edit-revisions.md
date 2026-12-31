# ADR-072 · Concurrent gallery edits

Accepted on 2026-12-31 for A05 and A09. Extends [ADR-060](ADR-060-gallery-editor-and-sharing.md).

## Context

An unsaved gallery title can remain on screen through a cover upload, a session renewal,
a route change or a refresh from another tab. Resending the whole form can undo a
shorter access period or a move out of the directory.

## Decision

Use the existing gallery revision. The settings and cover editors send `expectedRevision`
along with changed fields. A revision on its own is invalid. Existing partial clients
can omit the revision, but only a client that supplies it can detect a stale form.

The Worker checks both the submitted revision and the current D1 revision when writing.
Deletion also fences the write. Related credential and cache queue statements in the same
batch depend on the preceding single-row change. A lost race returns HTTP 409
`GALLERY_REVISION_CONFLICT`. No new table or durable draft store is needed.

The editor compares the last saved settings, the current tab's draft and the latest server
fields. It carries independent changes forward and retries only once. Access, listing and
retouch options form one group. Date and duration, download and original delivery,
and the two portrait options also stay together. Overlapping edits require an explicit
choice followed by a separate save. Credentials remain outside the draft. A revision
change with a pending password requires review and fresh entry.

## Verification

The gallery revision suite executes real migrated SQLite, including a second writer
between the preflight read and the D1 batch. Component tests cover both conflict
choices and password clearing. `npm run test:owner` also checks a title, a cover and
a seven-day access window in two tabs against a local compiled Studio.
