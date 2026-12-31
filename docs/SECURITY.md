# ATLAS security review and threat model

Milestone 10, 2026-12-16. Scope: the web app as built on `main` (Milestones 1–9). Re-run this review when a
milestone adds a network request, a new import format, or HTML rendering of anything new.

## What ATLAS protects

- **Notes and canvases** in the browser's private file storage (OPFS) for this site. Nothing is sent anywhere by ATLAS.
- **The person's control over changes**: nothing from outside (an import, a pasted Claude reply) changes a note without
  a preview and an explicit action, and the previous version is kept (Trash copy or conflict copy).

## Trust boundaries

| Input | Comes from | Handled by |
| --- | --- | --- |
| Note text | The person, or files imported from a zip | `renderNote` (Markdown → HTML), the index, the graph |
| Backup zip | Any file the person picks | `readZip` → `planImport` → preview → `applyImport` |
| Claude's reply | Pasted by the person | `extractReply` → diff preview → `applyReply` |
| Outgoing Ask Claude message | Notes the person picks | Copied to the clipboard and/or opened in the Claude app; no request from ATLAS |
| GitHub sync (opt-in) | The owner's private repository, written by ATLAS and by Claude | `src/sync/`: three-way merge, conflict copies, remote deletions go to the Trash |

## Findings

| # | Area | Finding | Status |
| --- | --- | --- | --- |
| 1 | Rendering | A `[[link]]` or `#tag` written inside an image's alt text or a link title was inserted as an element **inside the HTML attribute**, closing it early. The CSP blocks inline handlers, so no script could run, but the markup was wrong and the safety rested on one layer. | **Fixed**: placeholders inside a tag now become escaped plain text. Unit tests in `markdown.test.ts`. |
| 2 | Import | Size limits existed (zip 200 MB, unpacked 500 MB, 20 MB per file, checked before inflating), but not the number of files: a zip of a million tiny files would freeze the preview. | **Fixed**: 20,000-file limit, checked from the central directory before inflating. Unit test. |
| 3 | Import | Path traversal (`../`, absolute paths, backslashes, reserved `.atlas`/`.trash`) | Already safe: `normalizePath` refuses them; such entries are listed as skipped. |
| 4 | Import | Overwrites | Already safe: import never overwrites; differing files become dated copies. |
| 5 | Rendering | Raw HTML, `javascript:` and `data:` URLs | Already safe: micromark escapes HTML and keeps only safe protocols; regression tests added. |
| 6 | Ask Claude | Data leaving the device | By design, only what the person selects, shown before it's copied. ATLAS makes no network request (`connect-src 'self'`). |
| 7 | Ask Claude | A malicious or mistaken reply (prompt injection through a note's own text) | Contained: the reply is shown as a line diff; Apply needs a tap; the previous text goes to the Trash; stale notes are refused. The reply is never rendered as HTML outside the Markdown renderer. |
| 8 | Dependencies | `npm audit`: **0 vulnerabilities** (2026-12-16). 7 runtime packages: react, react-dom, micromark (+gfm), minisearch, fflate, d3-force. | Re-run before each release. |
| 9 | Service worker | Caches only same-origin GET requests for the app shell and build assets; never vault data. | Already safe. |
| 10 | CSP | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`. `'unsafe-inline'` for styles is needed by React `style` attributes and the launch-colour `<style>`; scripts stay same-origin only. | Kept. |
| 11 | Hosting | A `<meta>` CSP **cannot** set `frame-ancestors`, so another site could frame ATLAS (clickjacking) until the host sends headers. | **Release blocker for hosting**: see `docs/RELEASE.md` (headers). |

## Residual risks (accepted for now)

- **Safari may clear site data** after weeks without use, and an address change (new Codespace, new host) starts an
  empty vault. Mitigations: install guide, persistent-storage request, backup reminder. The real fix is a stable
  host plus regular exports.
- **Anyone with the unlocked iPad** can read the notes. ATLAS has no app lock or encryption at rest beyond the
  device's own. Out of scope for the MVP.
- **Inline styles**: a CSS injection could restyle the page, but cannot run script or send data
  (`connect-src 'self'`, `img-src` has no remote hosts).

## How to re-check

```
npm audit
npx vitest run tests/unit/markdown.test.ts tests/unit/backup-import.test.ts
```

## GitHub sync (added 2026-12-18, opt-in)

The owner asked for ATLAS to be Claude's second brain, which means notes leave the device by design when sync is on.

- **Where notes go:** only to the repository the owner connects. ATLAS **refuses public repositories** and tokens without write access.
- **Network:** `connect-src` now allows `https://api.github.com` (and nothing else). The token is sent only there, as a Bearer header.
- **The token** is a fine-grained GitHub token the owner limits to that one repository ("Contents: Read and write"). It is
  stored in the vault's reserved `.atlas/sync.json`: never exported, never uploaded (sync skips `.atlas/` except canvases),
  removed by Disconnect. Anyone with the unlocked iPad could read it; the token's one-repository scope limits the damage,
  and it can be revoked on GitHub at any time.
- **Changes coming in** (from Claude or any other writer) never overwrite silently: if a note changed on both sides, both
  versions are kept; a note deleted in the repository goes to the Trash, so it can be restored.
- **What Claude is told** about the vault is in `CLAUDE.md`, created on first connect and synced like any note.
- Residual risk: whoever can write to the repository can change notes (that's the point for Claude). Keep
  collaborators off the repository, and keep the repository private.

## Images (2026-12-23)
- Images are stored in the vault and shown with `<img>` from `blob:` URLs made from their bytes; the CSP is unchanged
  (`img-src 'self' data: blob:`). Web images in notes stay blocked by the CSP.
- SVG is allowed because an SVG shown through `<img>` never runs scripts or loads other resources.
- Only paths inside the vault resolve (no `..` above the root, never `.atlas/` or `.trash/`); names are sanitised and
  new images never overwrite an existing file. Files over 25 MB are refused (picking, import).

## AI Integrations / MCP 0.2 candidate (2026-12-30, unreleased)

New trust boundary, separate from GitHub sync: the PWA may contact a user-entered HTTPS `*.workers.dev` origin after the user explicitly connects. Both CSP definitions now allow that domain family; the client validates the Workers URL, passes only the dedicated dashboard token, omits cookies, and refuses redirects. The Worker enforces the exact configured PWA origin and independent credentials. Its private-vault checks and bounded reads remain active. This does not authenticate arbitrary origins or authorize other users to access the owner's vault.

- Read, dashboard and optional write bearers are separate. Existing read clients cannot call checkpoint writes. Write requests are constrained to a checkpoint slug/path and verified SHA; the underlying write GitHub credential itself has repo-level scope. No delete API.
- Dashboard index publishing is explicit and uses paths, SHA and normalized note words. Vocabulary can reveal sensitive content: the private owner must trust their Worker and KV namespace. Obvious credential patterns are skipped, not a guarantee of secret detection. Stale entries are ignored in retrieval, not immediately erased from KV. Delete the index key in Cloudflare to remove it.
- Optional analytics defaults off, retains up to seven days, and stores no raw queries, note bodies, note paths, credentials or client identity. The token estimate is not a billing or model-token metric. KV is eventually consistent and best-effort.
- Dashboard tokens are kept only in panel memory, not persisted in the vault, localStorage or service-worker cache. Local storage saves only the URL. Checkpoint bodies must not contain credentials.
- Required before release: verify real Worker binding configuration, origin restriction, revoked/invalid token handling, Free-plan limits, index and activity behavior, and the target iPad. No OAuth or multi-tenant shared server is included.
