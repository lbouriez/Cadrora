# ADR-083 · Gallery date and visitor deadline

Implemented locally for R17, R18 and R67. Human validation is pending before release.
Extends [ADR-058](ADR-058-gallery-access-deadline.md), [ADR-060](ADR-060-gallery-editor-and-sharing.md)
and [ADR-077](ADR-077-compatible-read-models.md).

## Decision

On gallery creation or an explicit change of `startsAt`, validate the ISO instant and
store it in UTC with millisecond precision. Reject instants that would require an
expanded UTC year. Validate supplied `timezone` values with the runtime’s
`Intl.DateTimeFormat`. Unsupported zones on new writes return HTTP 400.

Existing records keep their original timestamp and zone, including during edits
to unrelated fields. D1 applies a stored offset as an inverse time modifier so
the full ISO offset range works even when SQLite cannot parse it directly on a
timestamp. Truncate fractional seconds to milliseconds as JavaScript does.
The exclusive visitor cutoff remains the start instant plus the selected number
of 24-hour periods. No migration, grant change or adjustment for daylight saving
time is needed. Existing directory cursors still use the stored timestamp and ID.

The owner editor, sharing preview, directory cards and gallery headings display
the day in the gallery zone. When a runtime cannot interpret a stored zone it
displays dates and times in UTC. A locked gallery exposes only its calendar day
as optional `sessionDate` (`YYYY-MM-DD`) in format 2, alongside the existing
preview fields. The Worker computes it for both the directory and the direct
preview. The protected preview never supplies the zone or private media details.
Readers format that date with a fixed UTC calendar so their own zone cannot
move the day. On older servers that provide only `startsAt` to locked readers,
the fallback is its UTC date. The previous response projection omits
`sessionDate` and `accessEndsAt`.

## Verification

The lifecycle suite compares JavaScript and migrated SQLite one millisecond
before, at and after the cutoff for every offset minute, including stored
timestamps from earlier versions. The response-format suite exercises both
preview shapes with and without a deadline. UI tests reopen historical data
and compare the saved day in Toronto, Paris and Tokyo.
