# ADR-073 · Portfolio collection detail alias

Proposed for S02. Human validation of the new route is pending before release.

## Context

A collection titled “Catégories” can receive the valid slug `categories`.
Its public page requests `GET /api/v1/portfolio/categories`, which already returns
the category list. Reserving this slug would break existing links.

## Decision

Add `GET /api/v1/portfolio/collections/:slug` as an alias of the existing detail
handler. Both paths use the same slug validation, publication checks, response
schema and cache policy. The site uses the alias only for `categories`. The
category list, existing public pages and the slug `collections` keep their URLs.
No data migration is required.

## Verification

Check both slugs and the category list against migrated SQLite. Confirm that an
empty collection is absent on both detail paths. Open `/fr/portfolio/categories/`
and verify its collection title, category label and share image.
