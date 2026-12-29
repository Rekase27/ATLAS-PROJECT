# Atlas remote MCP — private read-only gateway

Status: implementation candidate validated with the official legacy and modern MCP JavaScript clients against the local Cloudflare workerd runtime; not deployed. This is a separate Cloudflare Worker; it does not change the PWA origin, browser files, GitHub sync, or the existing production Worker. The synced private GitHub Markdown vault remains canonical. No vault content or credentials are included in this public repository.

## Decision

Use a stateless read-only Streamable HTTP MCP endpoint on a separate Worker with a repository-restricted GitHub read credential. Reuse GitHub's tree metadata and blob SHAs for lightweight discovery and change detection. This keeps dependencies and infrastructure minimal. A database/vector search is unnecessary initially. Direct GitHub retrieval is still the fallback and the current way to record notes. This has less complexity than OAuth and a GitHub App but is a single-owner fixed-token prototype, not a published multi-user integration.

## What the tools do

- `atlas_catalog`: L0 path and skill metadata with a branch commit and blob SHAs.
- `atlas_get_context`: L1/L2 ranked Markdown excerpts; returns candidate skills without loading their bodies.
- `atlas_read`: L3/L4 bounded line-based note read; use `next_line` to continue and `if_sha` to skip an unchanged, already-read note.
- `atlas_list_skills`: discover original Claude skills by folder and filename without loading the large skill index or all skill contents.
- `atlas_get_skill`: read one selected original skill; references and missing supporting files are not invented.
- `atlas_get_changes`: compare up to 30 known paths and SHAs without loading file bodies.

Retrieval is keyword search over paths, not body-wide or semantic search. Pass the project name and meaningful keywords or a folder prefix. The excerpt budget is a conservative UTF-8 byte cap, **not** an exact model-token count; JSON framing, paths and metadata add overhead. Default excerpts are small; increase the budget or follow `next_line` to read a complete relevant skill. A single longer line, oversized note (>96 KB), truncated/oversized tree (>2 MB JSON), or incompatible file must be read directly through GitHub. The snapshot is pinned by commit and its blob entries; different tool calls may see a newer commit, so compare SHAs. Files beginning with a dot, images, symlinks, and reserved internal paths are not served. Only Markdown in the configured private repo is served. A maximum of six context note reads per request avoids unbounded GitHub requests; no shared data cache or logs.

## Tests

From the repository root, with Node 22+ (development/test environment only, not required on the iPad):
```sh
node --test mcp/tests/*.test.mjs
npm ci --prefix mcp
npm run test:integration --prefix mcp
```
Eleven focused unit/contract tests exercise HTTP, authentication, Origin rejection, bounded reads, lazy skill loading, SHA checks, private-repo validation and invalid inputs. Two integration tests run the actual Worker module in Cloudflare workerd (Miniflare) and connect the official SDK v1.32.3 (legacy) and v2.6.0 (2026-07-28 pinned) clients. Both perform authorized catalog/context/skill retrieval, verify unchanged hashes skip blob reads and test denied requests against a mocked GitHub API. The tests caught and fixed an invalid fetch receiver and unsupported redirect mode; manual redirect handling never follows unexpected redirects. Production Worker deployment, actual GitHub credentials, Cloudflare free-tier CPU limits and end-to-end Codex/ChatGPT authentication still need verification. Test dependencies do not ship with the dependency-free Worker.

## Setup without installing a CLI on the iPad

1. Create a **separate** Worker named `atlas-mcp` in the Cloudflare dashboard, on the Free plan. Do not replace the existing PWA Worker. Connect this repository and choose the MCP directory as the root for a Workers Build (deploy command `npx wrangler deploy`, run by Cloudflare's build service, not on your device), or use the dashboard Worker editor to paste `mcp/worker.mjs` as the module entry. Do not grant the public repository any vault access via a committed token.
2. In GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, create a new, expiring token restricted to the one private vault repo, Contents **Read-only** (metadata read is automatic). Do not reuse the PWA's read/write token. Keep the secret in the dashboard, never in chat or source.
3. In the MCP Worker's Settings → Variables and Secrets, set:
   - `ATLAS_VAULT_REPO` (text): the private vault's owner/name.
   - `ATLAS_VAULT_BRANCH` (text, optional): `main`.
   - `ATLAS_GITHUB_TOKEN` (secret): the new read-only token.
   - `ATLAS_MCP_TOKEN` (secret): a separate random token with at least 32 characters (prefer 32 cryptographically random bytes encoded as hex/base64url, using a password manager).
4. Deploy this Worker and copy its HTTPS URL with `/mcp`. The unconfigured Worker returns 503, unauthenticated requests return 401; it never falls back to anonymous access. Do not add CORS or remove authentication to make a client connect.
5. Test with MCP Inspector or a compatible client using header `Authorization: Bearer <ATLAS_MCP_TOKEN>`. Verify `tools/list`, an authorized query, unauthorized access, and a SHA-skipped read. Revoke/rotate secrets if exposed. Do not paste secrets into Codex prompts.

For a local or hosted Codex configuration supporting a remote MCP bearer secret, configure the URL plus a secure environment secret (example only):
```toml
[mcp_servers.atlas]
url = "https://atlas-mcp.<your-subdomain>.workers.dev/mcp"
bearer_token_env_var = "ATLAS_MCP_TOKEN"
```
For the ChatGPT web custom MCP/plugin setup, use the actual server URL and a supported authentication option that sends the fixed bearer token, if available for your account/workspace. Some surfaces require OAuth 2.1 instead; do not choose unauthenticated mode. In that case continue using the existing GitHub connector until OAuth is implemented. No public plugin submission is intended.

## Codex handoff

Use this prompt after opening the repository in Codex:

> Consult the private Atlas vault via the connected GitHub repository first. Check the latest Atlas MCP handoff and use relevant original skills on demand. Review and continue the MCP candidate under mcp/. The official legacy and modern SDK integration tests now pass with mocked GitHub on local workerd. Run them again after changes, then validate Cloudflare Free hosting and complete a secure private connection if supported. Avoid altering the existing PWA deployment or storing vault data or secrets in its public repository. Keep Atlas canonical. Until a secure MCP connection works, continue targeted GitHub retrieval; write compact checkpoints using the existing authorized Atlas path. Do not bulk-install skills.

## Follow-up

- Confirm actual free-plan CPU usage with a realistic vault. GitHub subrequests and rate limits still apply. No paid services or embeddings required for this first version.
- Add paginated/full-text retrieval and a lightweight, generated skill metadata index if the path search is insufficient. Keep the large original index and all original skills unchanged.
- Consider an OAuth 2.1 resource-server integration for interactive ChatGPT/Claude connection if fixed tokens are unsupported, and verify token audience and access controls.
- Add checkpoint writes only after defining constrained paths, conflict handling and a separate opt-in write credential. The initial MCP gateway is intentionally read-only.
- Measure retrieval input tokens on representative tasks with and without the gateway rather than claiming a percentage reduction.

References:
- https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/
- https://developers.cloudflare.com/workers/platform/limits/
- https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
- https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
- https://developers.openai.com/plugins/deploy/connect-chatgpt
- https://developers.openai.com/plugins/build/auth
