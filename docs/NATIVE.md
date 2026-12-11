# Native shells and Blade Pro

The native apps (Apple, Windows and other desktop, Android) are thin shells around this same built site.
They serve the bundled `dist/` and inject one object, `globalThis.BladeNative`, before the page scripts run.
**The website never has it, so on the web nothing is locked: every tool stays free there.**

## What the page does with it

`src/core/pro.js` decides which tools are Pro (a list of packs and ids, easy to change) and, only when
`BladeNative` exists, asks it which products the person owns.

| Member | Returns | Notes |
|---|---|---|
| `entitlement()` | array of owned product ids | Required. Missing or throwing leaves Pro locked, never open. |
| `purchase(productId)` | array of owned product ids after the purchase | Optional but a Pro app needs it. |
| `restore()` | array of owned product ids | Required by every store. |
| `price(productId)` | the store's localized price string | Optional. The page never hardcodes a price. |

Product ids: `pro_launch` unlocks everything that is Pro at launch. Features added later get their own ids
(`pack_<name>`) and `productFor()` in `pro.js` maps tools to them, so earlier buyers are unaffected.

Locked Pro tools show a paywall instead of the tool (`src/ui/views/paywall.js`) and are refused by the engine
(`runTool`), so a shared Blade link cannot run one either. The paywall carries the optional-support note in all
nine languages. Cards show a "Pro" badge only inside a native shell.

## Rules for shell authors
- Inject the bridge only into the bundled origin. Never expose it to other pages or frames.
- Entitlements come from the store's own receipt or license check on the device. No accounts, no server.
- Everything else the shells add (native networking, hardware transcode, files and folders, share and
  Shortcuts integration) is exposed through the same object in later steps and must be feature-detected by the page.
