# Blade licence keys (direct builds)

The Android direct build (and later the Windows and other desktop direct builds) unlock Blade Pro with a signed
licence key. Nothing is checked online and there are no accounts.

## Format

`BLD1.<claims>.<signature>`

- `claims`: unpadded base64url of UTF-8 JSON `{"v":1,"id":"<order id>","p":"blade","f":["pro_launch"],"iat":<unix seconds>,"h":"<masked holder>"}`.
  - `id` is the payment provider's transaction id, so a refund can name it.
  - `p` must be `blade`. `f` lists product ids: `pro_launch`, later `pack_<name>`, or `all` (a gift or comp key: every
    product, including ones added later). Unknown features are ignored.
  - A one-time purchase has no expiry.
  - `h` is a masked holder shown for support only (for example `j***@e***.com`); it carries no personal data beyond that.
- `signature`: unpadded base64url Ed25519 signature over the ASCII text `BLD1.<claims>`.
- The app embeds public keys only (unpadded base64url, comma separated, passed to the build). The private key is made
  offline by the owner and lives only in the licence worker's secrets. This repo holds no key.
- Pasting tolerates surrounding whitespace; padding, the standard base64 alphabet or other prefixes are rejected.

## Revocations

Refunds are listed in a signed list `BLDR1.<{"iat":<unix>,"ids":["<order id>",…]}>.<signature>` (same signing). The app keeps
the newest list it has seen and never accepts an older one. A missing or unreachable list never locks anyone out:
revocation only adds ids.

## Getting a key to the app

The checkout's claim page shows the key and a link `blade://license?key=<key>`; opening it in the app verifies and stores the
key. The key can also be pasted (Restore). Verification works on Android 8 and later because Ed25519 comes from
BouncyCastle (the platform's own Ed25519 exists only on Android 13+).

## Tests

`android/core` has unit tests with a test-only signing key (a fixed seed in `Fixtures.kt`) that signs nothing real.
Debug builds also trust that test key so QA can mint keys; release builds trust only the keys passed with
`-PbladeLicenceKeys=`.
