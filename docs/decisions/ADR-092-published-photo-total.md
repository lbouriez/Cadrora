# ADR-092 · Published gallery photo total

Proposed for human validation before release.

A viewer that opens after four 40-photo pages knows the position of photo 121 in gallery order. The last loaded position cannot tell it whether the gallery ends at 160 or 500.

The authorized first page of `GET /api/v1/galleries/:eventId/photos` adds optional `totalPublished` for format 2 readers. The first page varies by `X-Cadrora-Format` and has a distinct format 2 ETag. Existing readers without the header and all cursor requests retain their response shape. Access, deadlines, cursor revision checks, ordering and cache classification remain unchanged.

The first page incurs one count over published rows for this gallery in ordinary imports. An uncorrelated scalar subquery uses the same D1 statement and predicates as the ordered ID page. No media enumeration, new migration or counter maintenance is needed. The admin photo count includes unfinished work and cannot serve this purpose.

The viewer uses the total for the current gallery until pagination finishes. An older Worker can omit it. In that case the viewer shows just the position until the last page arrives. Portrait results retain their own ordering and count. Portfolio collections are already complete.

Verification includes SQLite pagination and compatibility tests, Playwright mixed-version and filtered links, and `npm run test:parks` with the real seeded gallery on desktop and phone layouts.
