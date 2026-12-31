# ADR-067 · Optional session booking destination

Status · Requested in the December 2026 review, action M03.

## Decision

Use one optional public HTTPS address per session. The photographer pastes the link to the public page of a booking provider. Cadrora neither embeds that provider nor transmits any visitor data to it on page load. The localized session dialog shows the domain beside its booking action. A direct, user-initiated link uses a no-referrer policy. No appointment, payment, availability request or personal data is stored. Existing contact actions retain their context when a direct contact method is available.

The server validates the address before storing it in the nullable `site_services.booking_url` column. The same shared schema validates API responses and the editor. The provider must use HTTPS with a hostname and no credentials. The operator is responsible for choosing a public URL without private tokens. API clients may omit the field when reordering sessions. Explicit null removes it, without rewriting photos or changing session visibility. Restoring a built-in example clears the destination.

## Verification

Apply migration 054 before releasing the editor and Worker. Check create, edit, reorder, public visibility and removal, including a client that omits the new field. Test both languages, a blank destination, invalid schemes and the read-only demo. The booking provider handles all later steps.
