# ATLAS

Second brain for AI and more.

Visual knowledge environment — iPad-first, runs in Safari and as a Home Screen PWA.
Markdown files are the source of truth for note content.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Type-check (app + tests) and production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests in WebKit with an iPad Pro 11 profile (Playwright) |

First-time e2e setup: `npx playwright install --with-deps webkit`.
WebKit on Linux approximates iPad Safari; it does not replace testing on a real iPad.

See [Architecture](docs/ARCHITECTURE.md), [Backlog](docs/BACKLOG.md), [Update log](docs/CHANGELOG.md), and [MCP setup](mcp/README.md).

## License

ATLAS is released under the [MIT License](LICENSE).
