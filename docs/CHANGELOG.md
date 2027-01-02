# Atlas update log

## Sidebar footer fix — 2027-01-02

- Sync status, AI Integrations, Trash and sidebar notices now occupy a separate bottom region, while the file tree and other sidebar views scroll independently. This prevents note rows from passing behind the footer on long iPad lists and compact layouts.
- Added an automated 320-note full-width and compact layout regression test. App-shell cache refreshed; vault data and sync logic unchanged.

## AI Integrations / MCP 0.2.0 — 2026-12-31

### Added
- **AI Integrations** in the sidebar and Settings: connection status, live skill and tool counts, index coverage, optional checkpoint-write status, recent activity, and this release summary.
- Description-aware skill discovery from the existing vault skill index. Skill bodies are still read individually, on demand.
- `atlas_search`: optional full-note term indexing and related-concept expansion, including matches not present in a note title. No embedding service or paid API is required. Only indexed terms from the exact currently synced Git blob are eligible; unsynced or stale entries fall back to path search. Limits and partial coverage are visible.
- Optional seven-day, last-30-call activity view; estimated source tokens not returned, not actual model usage. No raw queries, note text, paths or credentials in activity records.
- Optional `atlas_save_checkpoint` with an independent write credential, limited to `Codex/Checkpoints/`, with current SHA required to replace existing content.
- Remote MCP setup examples for Codex and Claude Code; existing manual Ask AI and GitHub workflows remain available.

### Access and privacy
- All installations of the updated PWA can open the dashboard. Each owner needs their **own** private vault, separately configured MCP Worker and credentials. No shared Atlas service, vault, or access token is included.
- Dashboard, note-term publishing, activity storage and write access require separate configuration; index publication is manual and activity logging and writes default off.
- Browser dashboard secrets stay in memory while the panel is open; the endpoint URL alone may be saved locally. The term index contains private vocabulary and paths even though raw note bodies are not uploaded. Use only private storage and a trusted Worker.
- Gateway remains read-only for the existing MCP token; the write token is independently revocable.

### Known limitations
- Released to the production Atlas PWA and the owner's separate MCP Worker after [PR #16](https://github.com/Rekase27/ATLAS-PROJECT/pull/16) passed CI, including WebKit E2E and MCP runtime tests. Each owner must still configure private dashboard authentication and optionally publish their own index. Authenticated production client and populated-vault checks remain pending.
- Search is bounded lexical full-note-term search with a small synonym/concept dictionary, not true embedding-based semantic search. Large notes, obvious credential patterns, unsynced notes, and notes outside index limits may be skipped; edit/sync and republish to refresh. Skill descriptions depend on the maintained canonical skill index.
- Activity is best-effort and can lag or be incomplete; Free plan quotas and realistic-vault CPU usage require deployment verification.
- A true OAuth connector for Claude web/iPad or ChatGPT is not included; documented Claude Code bearer configuration still needs a live client check.
- No measured percentage of token reduction yet. The displayed estimate covers only the selected sources and ignores tool/JSON/model overhead.

## MCP 0.1.0 — private gateway baseline

- Separate authenticated read-only Worker, six MCP tools for catalog, context, note reads, skill discovery, individual skills and change detection.
- Path-based search, byte-bounded excerpts and SHA-based unchanged checks; private GitHub vault remains canonical.
- No dashboard or persistent search/analytics storage in this baseline; the MCP Worker remains separate from the PWA.
