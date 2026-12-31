# Face-search guide

Face search is optional, gallery-scoped, and not an identity system. It is designed to help a visitor find **possible matches** in one gallery; it must never be described as recognition, identification, or a cross-gallery profile. HTTP paths use `/galleries`; `eventId` remains only an internal parameter and D1 relationship name.

## Data and access boundary

The visitor consents, chooses or captures an image, and processes it in the browser. The raw image remains a browser `ImageBitmap`; it is not sent to the Worker. YuNet detects faces locally. A single face is selected automatically; when several real faces are present, numbered boxes on the photo let the visitor choose the intended one. SFace then emits a 128-value finite, L2-normalized embedding. Only that embedding is posted to the search endpoint.

The Worker still independently checks event visibility, protected-event grant/version, event face-search enablement, active generation, expiry, and vector availability. A search never issues an event grant. Responses include bounded score, photo ID, revisioned thumbnail URL, moment, and capture time—not embeddings, coordinates, vector IDs, or identity claims.

Search is strictly per gallery. The Vectorize namespace is derived from the event ID and the Worker joins every candidate back to D1 with that same event ID, so a result from another gallery cannot be returned. For each direct match with a reliable capture timestamp, nearby search returns at most the four chronological photos immediately before and four immediately after it, and only inside a five-minute window. It does not use upload/creation time or a broad manually assigned moment label; a photo without a parsed capture timestamp produces no nearby context. After a successful search, the browser keeps sanitized event-photo references for direct matches and nearby moments in event-keyed `sessionStorage`; this restores the two result carousels after closing the viewer and powers the gallery's **All photos / Found for me** view for the current browser session. Stored references contain only photo ID, revision, thumbnail URL, capture time, and moment ID—not the selfie, crop, embedding, similarity score, or vector ID. The gallery keeps possible matches and nearby moments in labelled groups so temporal context is never presented as a facial match.

## Indexing after an ordinary import

1. Explain the processing to everyone pictured and obtain the necessary permissions. Enable **Optional face search** and save the gallery. No indexing runs automatically.
2. After import, open **Gallery settings → Portrait index**. Check the proposed expiry. The 30-day suggestion is editable before starting and is capped at the gallery deadline. New photos join the existing expiry.
3. Confirm permission, then start and keep the tab open. The browser retrieves prepared copies, detects faces and submits only the resulting patterns and indexing metadata. A stopped run can continue from the photos already scanned.
4. Check progress. An empty scan creates no index entries. When photos are published and the index is available, visitors can choose portrait search. Try the direct gallery link in a guest session. A missing or incorrectly sized model, a provider error or a slow availability check leaves ordinary viewing available.
5. **Purge portrait index** stops search and queues deletion. Track the cleanup status and investigate failures in **Maintenance**. For a later run, wait for cleanup to finish, enable the option again and refresh the panel. A scan started in another tab before cleanup cannot finish the new index. The gallery photos remain stored.

If you shorten gallery access, visitors lose access at the new deadline. Existing face patterns keep their original expiry. When that expiry is later than the new deadline, the portrait panel shows both dates and pauses indexing of additions. To include new photos within the shorter window, choose **Purge portrait index** and confirm. Wait for cleanup to finish, enable face search again and save the gallery. Check the new expiry and confirm permission before reindexing all photos.

The visitor’s selfie stays on their device. Their browser sends a 128-number biometric representation to this site’s Worker and Cloudflare Vectorize for the requested search. Cadrora saves no visitor query pattern. The gallery index itself remains stored until its expiry or an explicit purge, followed by provider cleanup. Contact the photographer for removal requests.

The client may submit faces only through an authenticated admin route. D1 uses deterministic face/vector IDs, natural keys, and partitions no larger than 100 faces. Vector namespaces use `face:{eventId}:generation:{generation}` or a digest when that value exceeds 64 UTF-8 bytes. Only `partition_id` is stored as indexed metadata.

The service initially queries at most 100 results without values or metadata, filters scores below `0.363`, and uses an HMAC-signed cursor for partition fan-out. Cursor-signing material is derived from `TURNSTILE_SECRET_KEY`; missing it fails search closed.

When event retention is configured, an embedding expiry cannot exceed event start plus retention days. Purge disables face search in D1 first, then queues provider cleanup.

## Model supply chain

`scripts/models/manifest.json` pins exact YuNet and SFace source URL, license, byte size, SHA-256, preprocessing, metric, and R2 destination key. Run:

```powershell
node scripts/models/download.mjs
```

The script reuses only checksum-valid artifacts and writes an ignored upload manifest. Use your authorized Cloudflare upload process to place the verified files at those exact `models/v1/...` keys. The Worker serves only the two allowlisted names and marks them immutable.

## Deployment status and showcase

`wrangler.jsonc` binds the production `cadrora-face-index` and isolated `cadrora-preview-face-index`, both configured at 128 dimensions with cosine similarity. Each must have the `partition_id` string metadata index. The official `CADRORA_SEED_DEMO=true` flow uploads checksum-verified model objects, creates the fictional public **Retrouvez vos photos** gallery, detects every clear face in its generated photos, and upserts the resulting SFace embeddings.

The demonstration find page offers three fictional guest portraits, Amelia, Daniel and Nora. Demo seeding processes them locally as release checks before publication. The portrait embeddings are used only for that transient assertion and are never uploaded; only embeddings derived from the generated gallery photos enter Vectorize. Results remain **possible matches**, not identity claims. A real event needs owner-authorized photo indexing through the authenticated admin route before it can return possible matches.

On a browser exposing `navigator.mediaDevices.getUserMedia`, **Take a selfie** opens a live front-camera preview and produces an in-memory JPEG only when the visitor selects **Use this photo**. On browsers without that API, or when permission is refused, that action is disabled or reports the fallback and the visitor can still use **Choose a photo**. The captured image follows the same local-only path as a chosen file.

## Browser runtime compatibility

The pinned YuNet artifact has a fixed `640 × 640` input. The browser must resize the selected image to that exact size before invoking the detector, and must scale the detected boxes and landmarks back to the original image dimensions. Do not change this to `320 × 320` merely to reduce client work: ONNX Runtime rejects that tensor shape and the visitor sees the feature-unavailable fallback.

Each raw stride head uses the OpenCV `FaceDetectorYN` geometry: the first two box values are center offsets, and width and height are `exp(value) × stride`. They are not left, top, right, and bottom distances. Clamp class and object scores to `[0, 1]`, combine them with the square root, then apply IoU NMS after decoding all three stride heads. A one-person portrait must normally yield one selected face; repeated boxes around that person are a decoder or NMS regression, not additional people.

The detector is initialized before SFace. SFace is downloaded and initialized only after a visitor selects a detected face and presses **Search this event**. This keeps ordinary face detection available if the larger recognition model cannot initialize, and avoids downloading the recognition model for a visitor who stops before searching. SFace input follows OpenCV exactly: aligned `112 × 112` RGB NCHW float32 pixels remain in the raw `0–255` range (`swapRB=true`, scale `1`). Do not apply `(pixel - 127.5) / 128`; it collapses cosine discrimination for this pinned model.

The WASM runtime is deliberately constrained to one thread. This works in browsers that do not expose cross-origin isolation / `SharedArrayBuffer` (including privacy-oriented browser configurations) without weakening the application-wide security headers. It trades some speed for a reliable local-only fallback. ONNX Runtime can print `Initializer … appears in graph inputs` while parsing the upstream SFace file; these are exporter optimization warnings, not a user-visible failure. Investigate the actual thrown error and tensor dimensions before changing model artifacts.

The SPA includes a public find-route object, but its quality and privacy behavior require manual release validation on iPhone Safari: model-cache persistence, WASM memory, camera/file selection, multi-face selection, protected-event grants, expiry, and failure behavior. Desktop unit tests do not establish that evidence.

## Operator response

- If model download, model integrity, vector binding, or cursor signing fails, leave the gallery available and show the feature as unavailable.
- Do not upload a visitor selfie to “debug” a failed search.
- Do not use scores as identity confidence or make eligibility decisions from them.
- A queued purge is not physical provider deletion until the scheduled maintenance runner completes it and the job state is verifiably `completed`.

See [`privacy.md`](privacy.md) and [`technical/facial-search.md`](technical/facial-search.md) for the retention and code-level rules.
