# ADR-089 · Publish the product guides with the showcase

Implemented locally for maintainer review. Extends [ADR-001](ADR-001-stack.md) and [ADR-070](ADR-070-dependency-maintenance.md). Public deployment and independent checks on the published domains are pending.

## Context

The French setup and delivery documents existed in the checkout while their links on the repository's default branch returned HTTP 404. The previous browser exercise supplied local Markdown for those links, so it succeeded even when a visitor could not read either page. The showcase and the documents it recommends need to ship together.

## Decision

Build nine static reading pages from the same checkout as the product sections. A fixed list associates the two beginner guides, two first-delivery guides, two Lightroom Classic beta guides, advanced setup, hosting costs and licence with their published paths. The navigation and the product links share these paths. Guide-to-guide links, including fragments, stay on the same origin. Links to project files outside this set and to providers remain external. Profiles with no product sections, including Studio and Atelier Giulia, receive no guide bundle.

Use `marked` 18.4.5 as an exact development dependency. Its GitHub-flavoured Markdown support preserves lists, tables, links and code examples without maintaining a second copy of the guides in HTML. It has no transitive dependencies in this lockfile. It runs in the build and in the development server only. No parser, extra request handler or JavaScript bundle is shipped to the Worker or the reading pages.

Only reviewed, checked-in documents are input. A request cannot select a filesystem path. Reject embedded images and raw HTML except the explicit document anchors, restrict outgoing links to HTTPS and display the licence's HTTP examples as text. This renderer is unsuitable for visitor submissions or owner content. Review any future extension to its input or permitted markup.

## Verification and release

Run `npm ci` and the unit tests for `guideDocuments`. They check the profile gate, document titles, language, fragments, allowed resources and navigation. Build Cadrora with the showcase enabled and run `npm run test:showcase -- --built`. From a fresh visitor context per language, follow the visible installation link and the delivery link. Check both HTTP responses, headings and the delivery page width. The test does not substitute a local response for any external document.

Use the [release checks](../technical/public-website.md#publishing-the-guides) on every public origin after publication. A local build cannot establish the state of the public deployment. Keep a prior complete release available for rollback. The website and the documents roll back together.
