# Lightroom Classic with Cadrora (beta)

[Français](lightroom-fr.md) · [First private delivery](after-deployment.md#private-delivery)

Prepare a gallery from your edited photos. After your clients make their choices, find the matching originals in a new Lightroom Classic collection.

> **Beta release.** The plug-in still needs verification in the Adobe application. Try both directions with three non-sensitive photos in a test catalog before using it for a client delivery.

The plug-in works with **Lightroom Classic on desktop**. It runs locally without Adobe or Cadrora credentials. You confirm each upload in your browser. It does not sync with Lightroom mobile or cloud storage.

## 1. Install the plug-in

1. Sign in to your website as the owner. For this test, [create a password-protected, unlisted gallery](after-deployment.md#private-delivery). Only protected galleries share favorites with the studio.
2. Under **Galleries**, open that gallery’s import page. Expand **Import from Lightroom Classic (BETA)** and choose **Download BETA plug-in (.zip)**. You can also get the ZIP from the gallery’s selections.
3. Unzip it into a permanent folder. Keep the `Cadrora.lrplugin` folder intact. On macOS it may look like a single file.
4. In Lightroom Classic, choose **File → Plug-in Manager → Add**, select `Cadrora.lrplugin` and check that **Cadrora (BETA)** is enabled. Both commands appear under **Library → Plug-in Extras**.

## 2. Prepare JPEGs in Lightroom Classic

Select the session originals in Library. For the first test choose three files with different names, such as `IMG_41.CR3`, `IMG_42.CR3` and `IMG_43.CR3`. Exclude videos and virtual copies. If you have both RAW and JPEG files, filter to RAW first.

Choose **Prepare JPEGs for Cadrora (BETA)…** and select a parent folder. Lightroom creates a new subfolder for your edited sRGB JPEGs, up to 3,840 pixels on the long edge. Wait for the confirmation and the `Cadrora.txt` receipt. Keep the files together with their original names. Your RAW files stay on your computer.

## 3. Review, send and publish

1. In Cadrora import, expand **Import from Lightroom Classic (BETA)** and click **Choose Lightroom folder**. Select the subfolder containing the JPEGs and receipt.
2. Cadrora checks the folder on your device. Confirm the destination gallery and JPEG count, then click **Send photos**. The receipt stays local.
3. Check the images and download settings. If you keep originals and offer them for download, guests can receive your exported JPEGs with any metadata they contain. **Publish the gallery separately.** Open its link in a second browser signed out of the admin area and enter the gallery password.

## 4. Match client choices to originals

1. In the second browser, mark the photo from `IMG_42.CR3` with a heart. In the admin area, open **Selections** for the protected gallery and go to favorites. Expand **Lightroom Classic (BETA)** and choose **Export .cadrora list**.
2. For client deliveries, prefer the **submitted selection** with its version number. Current retouch choices and favorites are available too. They can change after export.
3. In Lightroom Classic, select all three session originals. Choose **Library → Plug-in Extras → Import a Cadrora selection (BETA)…**. Open your `.cadrora` file, review the summary and confirm collection creation.
4. In this example, only **`IMG_42.CR3`** should be in the new collection. Check filenames as well as the match count. Edits, ratings and color labels stay unchanged.

A `.cadrora` file contains filenames and list details. It excludes photos, notes and passwords. Keep it private. The `Cadrora.txt` receipt is only for importing JPEGs.

## Troubleshooting

- **Folder rejected** — Choose the new subfolder created by the plug-in. Extra, missing, renamed or nested files prevent verification. After a cancellation, run the export again in a new folder.
- **No folder picker** — Drop just the JPEGs in the regular import area. Check for missing photos yourself.
- **Missing or ambiguous match** — The plug-in compares filenames without the extension and ignores case for letters A to Z. Other characters must match exactly. Different sessions can both have an `IMG_42`. Select only originals from the right session. The plug-in skips ambiguous matches.
- **List too large** — The plug-in accepts up to 10,000 photos and 4 MiB per list. Gallery and storage limits still apply.
- **Without the plug-in** — Use **Copy for Lightroom** or the TXT file for a submitted selection. Compare each filename. The JSON file includes photo IDs and notes.
