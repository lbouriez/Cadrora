# ADR 063 — Optional shared retouch submission

Accepted 2026-12-31.

## Context

A protected gallery already has a shared set of retouch flags and a separate heart control. A studio needs a fixed-size selection with a dated hand-off while retaining its existing replacement, filtering and download tools.

## Decision

- Leave current galleries unchanged unless their owner sets a quota of 1–200 in the retouch workspace. The number is exact. The cap bounds both the response and the immutable JSON snapshot well below a D1 row limit, including filenames and a 300-character note per photo.
- Use the existing retouch flags. When a quota is active the single-photo legacy route cannot change them. The versioned route requires a current gallery grant, a protected open gallery, same-origin writes and matching gallery and list revisions. Stale edits return 409. Hearts and temporary download checkboxes remain independent.
- Commit each photo change and revision increment in one D1 batch. Require a full list before accepting a submission. Snapshot the ordered photo identifiers, filenames, revisions, notes and submission time. The owner alone can reopen the list. Record the reopening time and retain earlier versions privately. No identifiers for individual people are collected. A shared gallery submission is not a signature.
- Owner-only reads remain available while offline. Demo administrators cannot access the hand-off endpoint. Guests see the current list only. Store no drafts, notes or exports in persistent browser state. Removing a gallery removes its history by foreign-key cascade. Individual photo removal leaves the name and note in any prior submission. Tell participants this before they write a note.
- Export original submitted names as UTF-8, plus a JSON receipt for exact disambiguation. A separate copy action prepares a Lightroom search string. No automatic Lightroom plug-in, e-mail or external data transfer is involved.

## Evidence

Migration 058 adds columns and a history table. `tests/unit/server/sharedSelection.test.ts` exercises real SQL, stale writes, access, history, removal and quota. `npm run test:selection` drives separate browser contexts against a disposable local Worker.
