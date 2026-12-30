# ADR-058 · Gallery access deadline

Accepted on 2026-12-30 for review item G01.

## Decision

A non-null `events.retention_days` defines an exclusive end for visitor access.
The Worker compares its current time with the start instant plus that many
24-hour periods. A day across a daylight saving transition can end at a
different local hour. The gallery time zone is used for display. The owner
form uses local noon for a new date and keeps the original instant and zone
when only other fields change. The start date does not schedule publication.

A gallery is available while it is published or unlisted, online, outside a
deletion job and before the deadline. Existing password grants still need a
current credential version. Grant issuance, previews, photo choices, related
photos, search and the media route all enforce that rule. D1 filters before
directory pagination, conditional writes and storage-key resolution.
The server returns an optional `accessEndsAt` ISO instant on public event
and protected preview objects and on the owner’s publication summary.
First publication, republication and additions are blocked with
`GALLERY_ACCESS_EXPIRED` (409) at the same instant. Owners can still withdraw
the gallery. A timed gallery and any directory page containing
one use `private, no-store`. The internal public media cache is consulted only
after the D1 check. The browser also removes expired content on a running page.

## Rollout and storage

This applies to existing rows. Before upgrading, review galleries with a set
duration, particularly events dated in the past. Set an appropriate period
or clear it to keep visitor access open. A still-published gallery reopens on
extension unless manually offline. Revoke an old password separately if required.
No schema migration, scheduled publication, purge, file deletion or reversal of
an earlier download follows from an access deadline. Expiry of face data and
explicit owner deletion are separate operations. Previously cached or saved
copies and transfers already authorized may outlive the cutoff.

## Verification

`tests/unit/server/galleryLifecycle.test.ts` exercises migrated SQLite, Hono
routes and a real locally signed grant with synthetic media. It checks both sides
of the cutoff, an offset crossing DST, unlisted links, protected choices, direct
and crawler links, unchanging file rows, and access restored by the owner.
