# Blade licence keys (direct builds)

The Android direct build (and later the Windows and other desktop direct builds) unlock Blade Pro with a signed
licence key. Every key is verified on the device against pinned public keys. Issuing and refreshing keys is the licensing service's job (Stripe checkout, claim, `/v1/licence/refresh`).

## Format

The shared licensing service's format v1 (its `docs/LICENCE-FORMAT.md`): `BLD1.<claims>.<signature>`. The verifier in
`android/core/.../licence/Licence.kt` is a copy of that service's Kotlin client and is checked against its shared vectors
(`core/src/test/resources/vectors.json`); keep them in step.

- `claims`: unpadded base64url JSON `{"v":1,"id":"lic_...","p":"blade-direct","f":["pro_launch"],"a":"<account id>","iat":<unix>,"exp":<unix, 0 = never>,"h":"<masked holder>"}`.
  - `id` is the unit of revocation. `p` must be `blade-direct` (the client app id). `a` is an account id, never a device.
  - `f` lists product ids the engine understands: `pro_launch`, later `pack_<name>`, or `all` (a gift or comp key: every product).
    Unknown features are ignored.
  - `exp`: the service mints short terms and clients refresh; `0` never expires. After `exp` there is a 7-day grace week
    (still unlocked), then the licence is expired.
  - `h` is a masked holder shown for support only.
- `signature`: unpadded base64url Ed25519 signature over the ASCII text `BLD1.<claims>`.
- The app embeds public keys only (unpadded base64url, comma separated, passed to the build). The private key is made
  offline by the owner and lives only in the licence worker's secrets. This repo holds no key.
- Pasting tolerates surrounding whitespace; padding, the standard base64 alphabet or other prefixes are rejected.

## Revocations

Refunds are listed in a signed list `BLDR1.<{"iat":<unix>,"ids":["<licence id>",…]}>.<signature>` (same signing). The app keeps
the newest list it has seen and never accepts an older one. A missing or unreachable list never locks anyone out:
revocation only adds ids.

## What the app contacts, and when

The Android app has the INTERNET permission: some native tools use the network, and licences are refreshed. For licensing it
talks only to the licensing service (a host fixed at build time; debug builds use its test host):

- `POST /v1/licence/refresh` with the current licence as the bearer token and `{"app":"blade-direct"}`, only when the licence has
  7 days or less left (or is in its grace week). The answer is verified against the pinned keys before it replaces the stored key.
- `GET /v1/revocations/blade`, at most every 6 hours, keeping only the newest validly signed list.
- `GET /v1/plans/blade`, only while someone without Pro looks at the plans screen: the public list of plans and prices. Nothing is sent with it.

At most one sync every 6 hours, off the main thread, at app start. A failed sync (offline, server error, forged answer, a refusal)
changes nothing: the licence keeps working until its expiry plus the 7-day grace week. Nothing else is sent: no device id,
no analytics, no personal data. Network tools send only what the person runs them with.

## Getting a key to the app

The checkout's claim page shows the key and a link `blade://license?key=<key>`; opening it in the app verifies and stores the
key. The key can also be pasted (Restore). Verification works on Android 8 and later because Ed25519 comes from
BouncyCastle (the platform's own Ed25519 exists only on Android 13+).

## Tests

`android/core` has unit tests with a test-only signing key (a fixed seed in `Fixtures.kt`) that signs nothing real.
Debug builds also trust that test key so QA can mint keys; release builds trust only the keys in
`android/release.properties` (or passed with `-PbladeLicenceKeys=`), and refuse to build with a test key among them.
