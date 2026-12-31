# ADR-074 · Concurrent portfolio and session edits

Proposed for R11 and R68. Human review of the stricter write contract is pending before release.
Extends [ADR-062](ADR-062-owner-workflow-continuity.md) and [ADR-067](ADR-067-optional-session-booking.md).

## Context

A tab can retain an unsaved French description while a second editor withdraws a collection,
changes its cover or translation, or hides a session and replaces its booking link. Sending
the first form in full undoes those edits even after a fresh read. A server read immediately
before an unconditional update also admits a race.

## Decision

Migration 060 gives each collection and session a positive D1 edit revision. Triggers advance
the revision on settings writes, including automatic collection withdrawal, cover removal,
session photo publication, reordering and example reset. The independent media revision still
identifies the published image. The owner reads the edit revision on the admin representation.

The collection and session PATCH routes accept only changed fields and require
`expectedRevision`. Omitting a field preserves it. An explicit nullable field can be cleared.
Each language and each text field can be edited separately. An ordered list of inclusions
or packages is one field per language. A session without stored copy retains its profile
fallback until a text edit materializes a complete bilingual override.

The Worker validates the proposed result, then checks the revision again in the D1 write.
The same statement checks photo eligibility when publishing or setting a cover. A session
swap compares both versions and updates both positions in one statement. Legacy site settings
synchronization and example-reset media cleanup run only after a successful write in the
same D1 batch. Reset also checks the pending image revision.

The browser compares the draft, its saved baseline and the current row when showing a form
and after a stale write. It retries independent edits at most once. An overlapping edit
requires a choice and a separate save. Either choice keeps unrelated changes. A confirmed
logout or a new login invalidates a pending retry. No draft is stored outside this tab's memory.

## Compatibility and verification

Apply migration 060 before the Worker and editor. A legacy full form without a revision
receives HTTP 409 `CATALOG_REVISION_REQUIRED`. A stale version returns HTTP 409
`CATALOG_REVISION_CONFLICT`. Copy any unsaved changes in an old tab before loading the
current editor. A new editor blocks saves when an older server cannot supply a revision.
Creation and image uploads retain their independent workflows.

The server tests use migrated SQLite and insert a competing write after the initial read.
The component tests cover an open tab, cached navigation, a fresh read, language changes,
a renewed or changed session, both conflict choices and an older server response.
