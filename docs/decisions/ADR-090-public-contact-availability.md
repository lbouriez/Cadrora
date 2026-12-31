# ADR-090 · Public contact availability

Implemented locally for review. Extends [ADR-066](ADR-066-editorial-home.md), [ADR-067](ADR-067-optional-session-booking.md) and [ADR-088](ADR-088-editable-mobile-framing-and-contact.md). The change affects presentation and keeps both API formats.

## Decision

All shared presentations use the same public settings to decide whether to offer direct contact. A validated email address or a telephone number that can produce an unambiguous call link enables the invitation. This applies to the navigation, introduction buttons, session and package links, About, privacy questions and the Studio launch checklist. An address, service area, map or custom text alone does not enable an invitation. A session with its own public booking URL still links directly to the provider.

The localized Contact route remains available. A visitor sees a stable heading and a loading indication on the first read. Static and React startup navigation offer Home and Privacy. They cannot assume the owner has published contact details. A failed first read offers a retry and any usable compiled public coordinates. The last successful settings stay in use during a background refresh and after a refresh error. For each field, null permits the compiled fallback and an explicitly empty value suppresses it. Only a successful settings snapshot without a usable method justifies a confirmed absence message.

The page can show location details and a travel radius independently. When reachable it also shows the localized introduction, verified session context and next steps. A custom email action requires a valid address and uses the same subject as the ordinary email link. If the visitor supplied a valid session ID, the custom email button remains disabled until the catalog responds. The ordinary address and telephone links stay available. A failed lookup leaves the email action usable without an unverified subject. A hidden action does not delete a translation or modify a session. The existing notice has its own visibility switch.

The phone field remains nullable text up to 60 characters. The public UI keeps the displayed label and derives a separate `tel:` link under the [documented syntax](../technical/public-website.md#runtime-site-settings). The optional trunk zero follows an international prefix and country code. An explicit extension becomes a separate `;ext=` parameter. A value outside that syntax remains readable and editable as text. The editor flags the absence of a call link. The parser cannot verify number assignment, reachability or dialer support for extensions.

## Verification

Exercise both languages with the Studio layout, a historical profile with no layout flag and the slide presentation. Test email, phone, booking only, cleared fields, location only and previous API responses. Check direct entry, an interrupted read, retry, a successful cache hit and a failed refresh. Check the Home-only session in a reachable studio and a studio without direct contact. Repeat on desktop and phone and confirm the saved session crop after reloading the editor. No live booking or message is sent.
