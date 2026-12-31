# ADR-087 — Editorial Home and stable navigation

Status: implemented locally, pending human review before release.

## Image choice

An editorial Home with no `home.layout` still uses the original edge-to-edge photograph. It keeps the historic `95vw` sizing of [ADR-056](ADR-056-owner-resolved-home-preload.md). Only profiles that render two columns use the narrower desktop rule from [ADR-066](ADR-066-editorial-home.md). The public renderer and optional HTML hint both call `homeHeroSizes`.

The existing `homeImagePreload: "full-width"` manifest field remains an opt-in. The build reads the actual Home layout to emit either a `full-width` or `split` marker. An unmarked document still triggers no optional owner read. No profile edit, new binding, image revision, API change or migration is required.

## Verification

Use new Chromium contexts for each language, viewport and pixel density. The optimized browser tests inspect the response bytes, selected file dimensions and visible frame at 390, 1000 and 1440 CSS pixels with DPR 1 and 2. A width descriptor or the browser’s density-adjusted `naturalWidth` alone cannot prove which file was served. The full-width regression check uses an unchanged first-generation Studio profile as documented in the [website guide](../technical/public-website.md). The browser can still choose a lower-resolution file when bandwidth or data-saving settings constrain it.

## Captions and phone framing

The editable caption in the split layouts is normal text following the image, with the same wrapping and proportions in the Studio editor and on the public page. A blank caption leaves no empty row. The editor renders the active draft and allows reviewing each translation independently. The demonstration link on the product cover stays a separate, keyboard-accessible action controlled by the configured destination.

## Short screens

A short landscape viewport at least 38 rem wide puts copy beside a bounded photograph. The Studio photograph stays on the left and the product photograph on the right. The description retains its body text size. Owner-edited text and additional actions can still extend below the viewport.

## Stable header

Editorial interior pages keep the translated notice slot above the navigation whether or not a notice is enabled. The compact controls have reserved space even while the visitor theme and language policies are unknown. On narrow screens a second row of controls leaves the studio name space to wrap. The default Sessions page keeps its header mounted while checking availability so an open menu retains keyboard focus. The Home header is shown after settings resolve and can retain its compact single row. The immersive menu is unchanged. Arbitrary owner text, custom font metrics and enlarged text can require more lines. The header grows to retain readability in that case.
