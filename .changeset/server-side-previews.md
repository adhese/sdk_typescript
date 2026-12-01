---
"@adhese/sdk": minor
---

Support previews in `fetchAds` from `@adhese/sdk/server`.

Pass the URL of the incoming page request as the new `url` option. When it contains `adhesePreviewCreativeId` parameters, the preview creatives are requested from `https://<account>.preview.adhese.eu` (or the new `previewHost` option) and replace the ads of the slots with the same format, marked with `preview: true`, just like the client SDK does. Without a `url`, `fetchAds` behaves as before.
