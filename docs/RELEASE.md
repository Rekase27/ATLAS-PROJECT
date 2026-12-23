# Release checklist

Milestone 10, 2026-12-16. **Deploying is a separate, explicitly approved step**: nothing in this file deploys
anything. Work through it on the commit you mean to release.

## 1. Code and tests

- [ ] `npm ci && npm run build`: the typecheck and the production build pass.
- [ ] `npm test`: unit tests pass (all 200 on 2026-12-17).
- [ ] `npm run test:e2e`: **WebKit** (Safari's engine) on the iPad Pro 11 profile, run by CI on every pull request (`.github/workflows/ci.yml`). Chromium runs don't count for release.
- [ ] `npm audit`: no high or critical issues (0 on 2026-12-16).
- [ ] `npm run test:perf`: budgets below hold.

## 2. Performance budget

Measured on 2026-12-16 on a 2-core cloud runner (an iPad with an M-series chip is expected to be faster).
Budgets are about 2x the measurement. `tests/unit/index.perf.test.ts` enforces the index rows.

| What a person feels | 5,000 notes (10 MB) measured | Budget |
| --- | --- | --- |
| Build the index (part of opening) | 1.3 s | 3 s |
| Search, per keystroke | 11 ms | 50 ms |
| Save one note (index update) | 0.7 ms | 16 ms (one frame) |
| Unlinked mentions for a note | 13 ms | 100 ms |
| Build the graph (5,080 nodes, 25,000 edges) | 46 ms | 300 ms |
| File tree | 10 ms | 50 ms |
| Export / import plan / import / vault check | 1.0 / 0.1 / 0.3 / 1.3 s | 5 s each |
| **Open the vault in the browser**, later launches (index cache; Chromium, `npm run test:perf:browser`) | **1.2 s**, search usable at once | 2 s |
| Open the vault, no usable cache (first launch, or after an update of the cache format) | 5.3 s (was 11.2 s before Milestone 10) | 6 s |
| Search results on screen (browser) | 77 ms | 200 ms |
| Open the graph view (browser) | 0.5 s; about 26 fps while it settles | 1 s |

**Very long notes** (2026-12-23, Chromium, `npm run test:perf:big`; the real 527,000-character NEXUS handover from
the owner's vault, run locally with `ATLAS_BIG_FILE` and never committed). Before → after this change:

| What a person feels | Measured | Budget |
| --- | --- | --- |
| Preview on screen | 1,090 ms → **222 ms** (the rest of the note renders in the background) | 400 ms |
| Longest freeze while autosaving | 104 ms → **42 ms** | 50 ms |
| Longest freeze when edits pause (search entry refreshed once, 1.5 s later) | (was part of every save) → **59–75 ms** | 100 ms |
| A key press, on screen | 17 ms (unchanged) | 33 ms |
| Open the note in the editor (from the tap to the text on screen) | 200 → **95 ms** (CodeMirror for notes ≥ 100,000 characters) | 200 ms |
| Back to Edit from Preview | 250 → **110 ms** | 200 ms |
| Search results on screen | 62 ms | 200 ms |

Later launches start from `.atlas/index-cache.json` (the note text and hashes, about the size of the notes), then
rebuild from the files in the background and swap the result in; edits made in the meantime are replayed. The
cache is never exported and is never the source of truth. Without it, opening is limited by reading every file
(about 2 s for 5,000) plus indexing.

## 3. Accessibility

- [x] Text contrast ≥ 4.5:1 in light and dark (lowest: secondary text 5.1:1); icons and separators ≥ 3:1.
- [x] Every button and field has an accessible name; no images without alt text (checked by script, all panels, Settings, Ask Claude).
- [x] Visible focus on every Tab stop; the editor shows a thin accent rule instead of a box.
- [x] Sidebar rail and file tree each take one Tab stop and work with arrow keys.
- [x] Reduced motion turns off transitions and animations.
- [x] Reflow at 320 px wide (Slide Over) without horizontal scrolling.
- [ ] VoiceOver pass on a real iPad: rail, tree, editor, dialogs, Ask Claude, canvas.

## 4. Real iPad

- [ ] Install from Safari (Share → Add to Home Screen); icon, launch colour, status bar in light and dark.
- [ ] Notes survive closing the app, a reboot and an update of the app (service-worker cache v4).
- [ ] Split View, Slide Over and Stage Manager sizes; portrait and landscape.
- [ ] Magic Keyboard shortcuts (⌘N and ⌥⌘N, ⌘O, ⌘K, ⇧⌘I) in Safari and in the installed app.
- [ ] Pencil: Scribble in the editor and in fields; drawing on canvas.
- [ ] Export a backup to Files, then import it on a fresh install.

## 5. Hosting (needs approval before anything is deployed)

Checked on Cloudflare (https://atlas-project.5hyrpynhsm.workers.dev) on 2026-12-23 with Cloudflare's URL Scanner
(an unlisted scan of the live page; it reads the real response headers). GitHub Pages cannot send headers.

- [x] A stable HTTPS address: the vault belongs to the address, so it must not change between releases.
- [x] The CSP sent as an HTTP header (same value as the `<meta>` tag) **plus** `frame-ancestors 'none'`, which a meta tag cannot set. Also `X-Frame-Options: DENY`.
- [x] Headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- [x] The page itself is revalidated on every load (`Cache-Control: public, max-age=0, must-revalidate`), so updates reach installed apps; hashed assets are cached for a year (`immutable`).
- [x] `CACHE` in `public/sw.js` bumped when the shell changes (v4 on 2026-12-23: folders, images, the big-note editor chunk).
- [x] Rollback plan: below.

### Rollback (if a release breaks something)

Notes are never at risk from a rollback: they live in the iPad's storage and in `Atlas-vault`, not in the app's build.
Only the app's code goes back.

1. **Cloudflare (main address):** Cloudflare keeps every deployed version. Dashboard → Workers & Pages → `atlas-project`
   → Deployments → pick the last good version → **Rollback**. It takes effect in seconds; the next merge to `main`
   deploys again as usual. (Through the API: `POST /accounts/{account_id}/workers/scripts/atlas-project/deployments`
   with the earlier version at 100%.)
2. **GitHub Pages:** revert the bad merge on GitHub (the pull request's **Revert** button, then merge the revert). CI
   tests and redeploys the previous code. The same revert also reaches Cloudflare.
3. **Installed apps** pick up the rolled-back version the next time they open online (the page is revalidated on every
   load). If an installed app still shows the bad version, close it fully and open it again.
4. Write down what broke in `docs/BACKLOG.md`, fix it on a branch, and release again through a pull request.

## 6. After release

- [ ] Open the installed app once; check Settings → This device (OPFS available, persistent storage, Home Screen: Yes).
- [ ] Note the released commit in `docs/BACKLOG.md`.

## Hosting: GitHub Pages (chosen 2026-12-17)

- Address: **https://rekase27.github.io/ATLAS-PROJECT/**, a stable address, so the vault stays put between releases.
- Deployed by `.github/workflows/ci.yml` (job `deploy`) on every push to `main`, **only after** audit, build, unit,
  performance and WebKit e2e pass. The build uses `ATLAS_BASE=/ATLAS-PROJECT/`; locally and in the Codespace the app still runs at `/`.
- Pages serves only the app. Notes never leave the iPad: they stay in that browser's storage for that address.
- **Limits of Pages:** it can't send custom headers, so `frame-ancestors` (anti-framing), `nosniff` and the
  Referrer-Policy header from section 5 are not set; the `<meta>` CSP still applies. Acceptable for personal use; move
  to a host with headers (e.g. Cloudflare Pages) before sharing ATLAS widely.
- Every Pages site of the same GitHub account shares the address `rekase27.github.io`, and with it browser storage.
  Don't host another app there that also writes a `vault` folder.
- Notes kept in the Codespace address don't move automatically: Export there, Import here.
- Rollback: revert the commit on `main` (the next deploy republishes the previous app), or re-run an older successful `deploy` job.

## Hosting: Cloudflare Workers (set up 2026-12-23)

ATLAS also runs at **https://atlas-project.5hyrpynhsm.workers.dev** (Cloudflare Workers with static assets; the owner
connected `Rekase27/ATLAS-PROJECT` with Workers Builds). Every push to `main` builds with `npm run build` (base `/`) and
deploys with `npx wrangler deploy`, using `wrangler.jsonc`. Unlike GitHub Pages, Cloudflare sends the headers in
`public/_headers`, including `frame-ancestors 'none'`. Source maps are not uploaded (`public/.assetsignore`).

The new address is a new origin: its vault starts empty. Connect GitHub sync there to `Rekase27/Atlas-vault` and every
note comes back. GitHub Pages keeps running until the owner has moved to the new address.
