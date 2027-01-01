# ADR-094 · Full-viewport photo viewer

Accepted on 2027-01-01 following the request for a shared full-screen layout with the entire composition visible by default. This replaces the frame and backdrop rules in [ADR-042](ADR-042-photo-proportioned-viewer.md).

## Decision

The gallery and portfolio viewer fills the dynamic browser viewport with a solid dark background. The selected photo is centred at its largest uncropped size. Both image layers use `contain`. Zooming is an explicit visitor action. Resizing the viewport or navigating to a new photo restores the full composition.

The top row has a compact position counter, any permitted photo actions, zoom and close. The counter opens thumbnails on demand. The dialog keeps a localized accessible name and follows [ADR-092](ADR-092-published-photo-total.md) for the total, including older responses and filtered results. A separate progress bar is redundant.

The bottom row centres the gallery heart between the previous and next buttons. Portfolio photos keep navigation without a heart. Targets are at least 44 CSS pixels and respect display cutouts. A tap hides or restores controls. Double tap or pinch zooms into a detail, and dragging pans while enlarged. Embla handles horizontal swipes at the fitted size. Keyboard navigation, Escape, focus containment and restoration remain available.

## Boundaries and verification

The viewer continues to use `ProgressivePhoto` and the existing authorized variants. This change requires no new media route, storage operation, authorization or dependency. Playwright checks both orientations across phone, unfolded foldable, tablet and laptop layouts, tactile gestures, focus and gallery actions. The seeded parks test renders the landscape photo 19 and portrait photo 3 from the 500-photo collection.
