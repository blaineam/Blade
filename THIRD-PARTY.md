# Third-party components in the native apps

Blade itself is licensed under the GNU AGPL, version 3 or later. The native Android app bundles these open components; none of them contacts a server.

| Component | Used for | Licence |
|---|---|---|
| AndroidX Media3 (Transformer, Effect, Common) 1.11.1 | Batch Convert Video and Audio on the device's hardware codecs | Apache 2.0 |
| Tesseract4Android 4.9.0 (wrapper) and Tesseract OCR | Read Text from Images (OCR) | Apache 2.0 |
| Tesseract `tessdata_fast` language data (English, German, Spanish, French, Italian, Japanese, Korean, Portuguese, Simplified Chinese) | OCR languages | Apache 2.0 |
| ONNX Runtime for Android 1.32.0 | Runs the background-removal model | MIT |
| U²-Net `u2netp` weights (ONNX export published with the rembg project, MIT) | Remove Image Backgrounds on Android | Apache 2.0 |
| Bouncy Castle | Licence signature checks | MIT-style (Bouncy Castle licence) |

The Tesseract language files are fetched at build time by `android/scripts/fetch-tessdata.sh` from one pinned commit of
`github.com/tesseract-ocr/tessdata_fast` and checked against SHA-256 values; they are not stored in this repository. The Apache 2.0 licence text
for Media3, Tesseract and the language data is at https://www.apache.org/licenses/LICENSE-2.0 and ships inside each project's source.
The background-removal model is fetched at build time by `android/scripts/fetch-models.sh` from one release of `github.com/danielgatis/rembg` and checked against a SHA-256 value; it is not stored in this repository.
The Apple apps use Apple's own frameworks (Vision, Core Image, AVFoundation, Network) and bundle nothing from this list.
