---
"@adhese/sdk-shared": patch
"@adhese/sdk": patch
---

Fix `fetchAds` from `@adhese/sdk/server` throwing `DOMParser is not defined` on Node when an ad has an HTML `tag` or `body`.

The check whether an ad's `tag` or `body` is HTML used the browser-only `DOMParser`. It now uses only the tag check it already did, which accepts the same strings and also works without a DOM.
