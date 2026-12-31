# ADR-085 · Optional public pages and private link previews

Implemented locally for review. Human approval of the document routing change is pending before release. This extends [ADR-039](ADR-039-profile-session-slides-and-about.md), [ADR-046](ADR-046-optional-sessions-page.md), [ADR-048](ADR-048-static-not-found-documents.md) and [ADR-066](ADR-066-editorial-home.md).

## Optional pages

About follows the Sessions rule. The Worker checks the relevant D1 switch for the exact unprefixed, French and English paths, with and without a trailing slash. The read has a 250 ms deadline. An enabled path serves the static document or redirects a legacy link with its query. A disabled page returns a localized 404. A missing row, unknown switch or failed read returns a localized 503. The errors are unindexed, uncached and useful without scripts. Neither page affects Home placements. Home keeps its existing optional preload and Contact retains its localized assets and bounded legacy language lookup.

The sitemap and language guide omit optional pages without confirmed availability. The initial disclosure and the React loading screen have no reliable visibility flags or collection list. They omit Sessions, About and Portfolio on every profile. The interactive navigation adds enabled pages after settings arrive. Photographer profiles promote Portfolio only when a public collection has at least one photo. Empty or unavailable lists leave direct Portfolio URLs usable. A collection error retains its return link to the parent index. Other missing pages link directly to Home. The product showcase retains its example links. A text-only About page has no portrait loading gate, including when a profile combines Studio with split or immersive About.

## Sharing

A recognized crawler on a protected, unlisted or missing gallery receives a document with only the escaped public name and the owner's default language. A bounded identity failure falls back to a neutral translated label in the configured language. Omit canonical links, gallery identifiers, titles, descriptions and photos. Keep 404 for unavailable galleries, private no-store caching and the HTML and HTTP indexing exclusions. Published public links retain their authorized cover and use the matching translation when provided. Ordinary gallery navigation, grants and both API formats are unchanged.

## Verification

Check both switches independently on migrated D1, all URL aliases, index entries, disabled and unknown responses, and Home and Contact during an outage. Check no-script navigation in both languages, late or empty collections, direct links and text-only About with different presentations. Exercise crawler requests with a private cover and a client name in the slug. No schema, dependency or admin change is required.
