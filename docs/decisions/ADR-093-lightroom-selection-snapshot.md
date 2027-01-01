# ADR-093 · Consistent Lightroom Classic selection exports

Proposed for human validation before release.

A guest can remove a photo near the start of a selection and add another at the end between two 48-photo reads. Even with a stable total and no repeated IDs, combining the pages can produce a list that never existed.

The owner downloads current favorites or retouch choices through `GET /api/v1/admin/galleries/:eventId/selections/lightroom`. The required `view` is exactly `favorites` or `retouch`. One D1 statement checks the protected gallery and deletion fence, reads published choices in the thumbnail grid’s `sort_key, id` order and computes the count and UTF-8 filename payload size. Reading one extra candidate detects overflow. The query suppresses filenames above the count or payload limit and avoids a single large aggregate string that could exceed D1’s row limit.

Only a managing owner can read the no-store response. It contains the gallery ID, slug, view and ordered names. Shared validation limits the completed UTF-8 manifest, including header and line endings, to 4 MiB and 10,000 names. The browser checks gallery identity, view and expected count. Stale totals, invalid data, revoked rights and unavailable routes stop the download. There is no fallback to reading multiple pages.

No migration, new dependency or change to the existing thumbnail pages, submitted selection receipts or plug-in format is required. Older clients can still read the historical pages. Reload the updated client to use the snapshot. An export reflects choices when the statement ran. A reusable record of a submitted selection still comes from its versioned receipt.

SQLite and client tests cover lists larger than one page, a same-count exchange, authorization, size limits, malformed results and older servers.
