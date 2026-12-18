# Security

Blade is hundreds of small tools that run in your browser. The promise is simple: no uploads, no accounts, no tracking.

## How to report a problem

Please report it privately, so it can be fixed before anyone can misuse it:

1. Open this repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Tell us what you found, how to reproduce it, and which version or commit you tested.

Please do not open a public issue or share details elsewhere until a fix is out. Please leave real
personal data, passwords and keys out of the report; made-up examples are plenty.

## What to expect

- A reply within a few days.
- A fix as quickly as we can make a safe one.
- Credit in the release notes, unless you would rather stay unnamed.

## What is in scope

- **Privacy:** any tool or page that sends your input, files or links to a server.
- **Script injection:** tool output, share links and saved pipelines that could run code in the page.
- **Parsing:** crashes, runaway memory or time from files such as PDFs, archives, images, audio and video, or from regular expressions and formats.
- **The Shortcuts and share-link paths:** anything that makes them do more than the tool the person chose.
- **The offline cache and the build:** the service worker, and anything in the build or deploy path that could ship code that is not ours.
- **Weak cryptography:** the tools that make hashes, keys, passwords and tokens should do it correctly.

## What is not in scope

- Someone who already has full control of your computer or browser.
- Tools that are wrong about a niche format; those are welcome as ordinary issues.

## Supported versions

Only the latest release gets security fixes. Please update before reporting, if you can.

Thank you for helping keep the tools safe to use.
