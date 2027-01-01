# Review follow-ups

On 2026-10-25 the owner deferred five larger improvements. Subsequent requests covered parts of each. This list separates available features from ideas for testing with studios. Open items are proposals, without a delivery date.

| Area | Available today | Still open |
| --- | --- | --- |
| First delivery | The [Windows wizard](deployment.md) guides a fork owner through setup. The [launch checklist](after-deployment.md#launch-readiness-checklist) covers checks after deployment. | A readiness check in the administration area could verify the public site, contact details and a private delivery after installation. Run the [five-studio pilot](pilot.md) to learn where owners need help. |
| Client proofing | [Shared retouch selections](decisions/ADR-063-shared-retouch-handoff.md) support a quota, notes, dated submission receipts and reopening. [Lightroom Classic (beta)](lightroom.md) can create a collection from a list. | Let two guests rehearse a submission and reopening in the showcase. Explore an optional notification to the studio, final approval of retouched images and individual decision-maker access. |
| Shareable sessions | [Direct links](decisions/ADR-086-session-links.md) open the matching visible session on Home or Sessions. A session can also link to an [external booking page](decisions/ADR-067-optional-session-booking.md). | Standalone pages with individual share previews, related work and questions remain possible if the existing links prove insufficient. |
| Mobile delivery | The [download controls](technical/public-gallery.md) support individual files, a device folder where supported and a local ZIP of up to 100 photos and 250 MB. | Persist a download basket through an interruption, show its estimated size and let the visitor resume bounded batches. Recheck access before resuming a private download. |
| Owner operations | [Maintenance](technical/maintenance.md) covers scheduled jobs, logs and media checks. The [backup procedure](backup.md) includes manual export and verification by restoring locally. | Explore alerts, scheduled backups and a recovery exercise on a second isolated host. Confirm that private galleries still require access and that expired content stays unavailable. |

For a first trial, use the existing public demonstration and a test gallery. Compare a delivery message in the customer’s language with a printable gallery QR code that excludes the password. Ask whether owners need expiry reminders. Defer a native calendar, payments, client management or print fulfilment until studios have described a recurring problem.

Cadrora remains a demonstration website. Home explains the flow and the other pages show the result. Keep the existing navigation.
