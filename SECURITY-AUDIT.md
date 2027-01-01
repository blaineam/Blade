# Security Audit

- **Last audit:** 2026-12-09 (AI-assisted, Claude, iterative loop)
- **Audited commit:** 9e5ebf8d0808031f2c16a196470c583c334cb46d
- **Result:** clean after 1 pass
- **Method:** see AUDIT-PROMPT.md template (checklist + fix-until-clean loop)

## Findings fixed
| # | Severity | Area | Summary | Fix commit |
|---|----------|------|---------|------------|
| - | - | - | No real findings. | - |

## Accepted risks (do not re-raise)
- html-minifier-terser 7.2.0, used by HTML Minifier, has advisories with no patched release (checked 2027-01-01): GHSA-64vc-xmc6-68xc, GHSA-8hjf-fpv2-qp3w, GHSA-8qm5-hj8f-2jcg, GHSA-fqqw-8w82-9whr, GHSA-rhj3-8v7v-9x9v, GHSA-w94h-pxwq-2r67, GHSA-xj2w-hgmw-33h3, GHSA-xwg2-h89f-j6f4. Accepted because Blade only returns the minified text to the person who supplied the input and never renders or runs it; the URL rewriting and script-template options are not enabled; a slow input only stalls that person's own run. Look again when a fixed release or a maintained replacement exists.
- gitleaks hits in src/tools/security.js:305 (MD4 test vector) and :1242 (jwt.io sample JWT) are public sample data, not secrets.
- Third-party actions: only first-party actions/* use tags; others are SHA-pinned.

## Owner action required
- None.

## History
| Date | Commit | Passes | Result |
|------|--------|--------|--------|
| 2026-12-09 | 9e5ebf8 | 1 | clean after 1 pass |
