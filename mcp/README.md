# Atlas remote MCP — private gateway

**Status:** 0.2.0 feature candidate, not deployed. The 0.1.0 read-only gateway can continue in use. Deploy the MCP Worker separately from the PWA; neither the public repository nor its deployment should contain private vault material or credentials.

## Features

Read tools (available to the original bearer):
- `atlas_catalog`: L0 path/skill metadata and current Git commit/blob SHA.
- `atlas_get_context`: L1/L2 ranked Markdown excerpts and candidate skills without loading their bodies.
- `atlas_read`: L3/L4 line-based read, bounded by a conservative UTF-8 byte ceiling. Use `next_line` to continue and `if_sha` to skip an unchanged note.
- `atlas_list_skills`: title/category/available description discovery from the existing canonical skill index, without loading individual skill bodies.
- `atlas_get_skill`: read one selected original skill note. Read referenced files separately when necessary.
- `atlas_search`: ranked metadata for titles, descriptions and optional synced full-note terms; related concepts expand keywords.
- `atlas_get_changes`: compare up to 30 known paths and blob SHAs without reading bodies.

Optional write tool (only with separately configured write bearer):
- `atlas_save_checkpoint`: create/update `Codex/Checkpoints/<id>.md`, using a lowercase slug and a required current blob SHA to replace existing text. No arbitrary paths or deletes. Maximum 16,000 UTF-8 bytes. No secrets; simple credential detection is not a complete secret scanner.

Each request checks that the configured repository is private and pins its catalog to the current commit. Only regular Markdown files with safe paths are accessible. Different requests may see different commits. Notes over 96 KB, trees over 2 MB, certain long lines and files outside the index limits require direct GitHub retrieval. Output budgets are byte caps, not exact model-token counts. Use targeted searches and follow SHA/line references rather than loading all notes or skills.

## Setup from an iPad (no local CLI)

### Existing read-only gateway

1. Create or reuse a **separate** Cloudflare Worker on your own account (Free plan is the intended starting point). Use the Cloudflare Workers Builds Git integration for this repo with root directory `mcp` and deployment command `npx wrangler deploy` (runs on Cloudflare, not the iPad). Deploy both module files, `worker.mjs` and `integrations.mjs`; pasting the entry module alone is not sufficient.
2. Create a fine-grained, expiring GitHub token restricted to your one **private** vault repo, Contents Read-only.
3. Worker Settings → Variables and Secrets:
   - `ATLAS_VAULT_REPO` (text): private vault owner/name.
   - `ATLAS_VAULT_BRANCH` (optional text): defaults to `main`.
   - `ATLAS_GITHUB_TOKEN` (secret): read-only GitHub token.
   - `ATLAS_MCP_TOKEN` (secret): independent random bearer, at least 32 characters (prefer 32 random bytes encoded as hex/base64url).
4. Deploy and retain the HTTPS `https://<worker>.<account>.workers.dev/mcp` URL. Test authorized tools/list and a selected read, plus unauthorized denial. Never remove authentication or commit credentials to the source repository.

### Optional dashboard, search index and activity

1. Upgrade the PWA and Worker to the new release together. In Cloudflare, set:
   - `ATLAS_DASHBOARD_ORIGIN` (text): the exact HTTPS origin of the PWA, without a trailing slash.
   - `ATLAS_DASHBOARD_TOKEN` (secret): a separate high-entropy bearer, never the GitHub, read-MCP or write token.
2. For body-term indexing and optional activity, create a **private per-owner Workers KV namespace** in your account and bind it to the Worker as `ATLAS_DATA` (Settings → Bindings). Do not share a namespace between owners. Dashboard connection and description search work without KV.
3. For recent activity, opt in by setting `ATLAS_ACTIVITY_ENABLED` to the string `true`. Default is off. Only timestamp, tool, success, selected source/excerpt bytes and an estimated avoided-token count are recorded. Events expire after seven days; the dashboard shows at most 30. KV is eventually consistent; failures may omit events. Review the [KV limits](https://developers.cloudflare.com/kv/platform/limits/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) before enabling, and disable optional features if Free plan quotas are inadequate.
4. Open Atlas → AI Integrations (also in Settings). Enter the Worker's `workers.dev` URL and the dashboard token. The URL may persist locally but the token is cleared when the panel closes. Refresh verifies the live server; it does not prove that every AI client is connected.
5. Sync the PWA vault to GitHub first. If desired, explicitly confirm and publish the index from the dashboard. The app generates normalized unique terms from full eligible note bodies with note paths and Git blob hashes; the Worker verifies the hashes against the current private repo. Skill bodies and hidden paths are not indexed. The payload is limited to 650 notes / 850 KB; per-note and overall limits can omit or partially cover notes. The index contains sensitive vocabulary and paths, and is not encrypted by the app or safe to publish publicly. Republish after syncing changes. Stale matches are excluded automatically; outdated vocabulary remains in the KV value until replacement or deletion. Delete the `atlas-search-v1` key in your private namespace to remove the index; remove the binding and disable logging if you no longer use them. The app does not send raw note bodies in this index request.
6. Dashboard CORS accepts only the configured PWA origin. The dashboard credential authorizes dashboard/status and index publication only; it never authorizes agent tools. The PWA does not send its GitHub sync token to the Worker.

### Optional scoped checkpoint writing

Leave disabled unless needed. In GitHub, create another fine-grained expiring token restricted to the private vault repo, Contents Read and write. In the Worker, set `ATLAS_GITHUB_WRITE_TOKEN` and an independent random `ATLAS_MCP_WRITE_TOKEN` (at least 32 characters). The GitHub token itself is repo-wide; the Worker enforces the narrower checkpoint path. Grant the write bearer only to a trusted agent. Keep other clients on the original read-only token. Updating an existing checkpoint needs its current blob hash. A stale hash fails instead of overwriting. Revoke the write bearer and GitHub write token to disable the capability.

### Client configuration

Codex, in environments supporting remote MCP and a bearer environment secret (example, do not put actual secrets in a prompt):
```toml
[mcp_servers.atlas]
url = "https://atlas-mcp.<account>.workers.dev/mcp"
bearer_token_env_var = "ATLAS_MCP_TOKEN"
```

Claude Code, in its supported client environment, use HTTP transport and a secure environment variable for the bearer, for example in local/project MCP configuration:
```json
{
  "mcpServers": {
    "atlas": {
      "type": "http",
      "url": "https://atlas-mcp.<account>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer ${ATLAS_MCP_TOKEN}"
      }
    }
  }
}
```
Verify official client configuration support for the version in use. See [Claude Code MCP](https://code.claude.com/docs/en/mcp). This is a setup example, **not** a live Claude connection. Claude web/iPad and ChatGPT custom connectors may require a supported OAuth flow; this Worker does not provide OAuth. Do not select anonymous access. Until compatible secure authentication is available, continue using targeted GitHub retrieval / Atlas Ask AI instead.

## Verification

From the repository root in a development environment (no local iPad CLI needed):
```sh
npm ci
npm run build
npm test
npm ci --prefix mcp
npm test --prefix mcp
npm run test:integration --prefix mcp
```

The MCP unit/contract tests cover request validation, auth role isolation, origin and credential checks, private repo enforcement, lazy skill loads, SHA checking, index freshness and scoped writes. Runtime tests use official legacy and modern MCP clients against the local Cloudflare workerd runtime with mocked GitHub. These are not production deployment, real credentials, or e2e Claude/Codex tests.

## Remaining work

- Test real read and optional write roles, CORS, KV, and realistic-vault Free plan CPU/quotas before deployment.
- Measure actual retrieval token usage on representative projects before claiming savings.
- Consider true embedding-based semantic retrieval only if concept-expanded lexical matching is insufficient.
- Design and verify OAuth 2.1 resource-server authentication for interactive web/iPad clients if needed.
- Follow the [update log](../docs/CHANGELOG.md) and [security review](../docs/SECURITY.md).
