# Necro-Docs

**Resurrect legacy code with AI.** Necro-Docs is a codebase archaeologist: it turns an unfamiliar GitHub repository into an explainable engineering workflow, from analysis to a verified Pull Request.

Built for the **Kiroween Hackathon (Frankenstein category)** with [Kiro](https://kiro.dev).

```text
GitHub URL
→ repository analysis
→ key-file graph and forensic findings
→ Voice Séance / blast-radius investigation
→ Surgical Patch
→ GitHub branch and Pull Request
```

Live demo: https://necro-docs.vercel.app

## Features

| Feature | What it does |
| --- | --- |
| **Repository analysis** | Reads a repo through the GitHub REST API (no clone). Analyzes up to 400 source files within a 3.5 MB budget. |
| **Forensic findings** | Detects weak error handling, unsafe HTML, secrets, duplicated blocks, deep nesting, monolithic files, and technical debt, with line numbers and source evidence. |
| **AST-aware scanner** | Uses the TypeScript compiler API so template strings and prompts are not mistaken for duplicate code. |
| **Rot score** | A bounded 0–100 heuristic per file and per repository (not a bug count). |
| **Dependency graph** | Key files first. Search, dependency navigation, and blast radius reveal more files. Coverage is stated honestly (`Key files 30 · Revealed 2 · All files 344`). |
| **Autopsy inspector** | Per-file overview and scrollable source code. |
| **Voice Séance** | Ask questions by voice or text. Spotlight cards focus the relevant nodes. Google Cloud TTS with browser speech fallback. |
| **Surgical Patch** | Generates a complete patched file and a real diff. |
| **Pull Request** | Verifies the file still matches the analyzed snapshot, then creates a `necro/fix-*` branch and opens a PR. |
| **Kiro MCP server** | Lets Kiro analyze repos, read findings, scan code, and propose patches. |

Findings are heuristic evidence. They are not proven vulnerabilities unless the source shows it.

## Tech stack

- Next.js 16 (App Router), React 19, TypeScript (strict)
- Tailwind CSS 4, shadcn/ui primitives, Lucide icons
- Zustand, React Flow
- TypeScript compiler API for AST scanning
- GitHub REST API and a GitHub App for sign-in and private repos
- Gemini / OpenAI-compatible explanation providers, Google Cloud Text-to-Speech
- Vitest and fast-check (property-based tests)
- Model Context Protocol SDK

## Getting started

### Prerequisites

- Node.js 20 or newer
- npm
- A GitHub account

### 1. Install

```bash
git clone https://github.com/farhnn0/necro-docs.git
cd necro-docs
npm ci
```

### 2. Configure environment

```bash
cp .env.example .env.local        # PowerShell: Copy-Item .env.example .env.local
```

The app runs with no keys at all. Each key unlocks more:

| Variable | Needed for |
| --- | --- |
| `GITHUB_TOKEN` | Higher GitHub rate limits. Required for "Create Pull Request" unless the user pastes a token in the PR dialog. |
| `GEMINI_API_KEY` or `OPENAI_API_KEY` | AI explanations, Voice Séance answers, AI patches. Without a key, static analysis and static fixes still work. |
| `GOOGLE_CLOUD_TTS_API_KEY` | Server-side voice. Without it the browser's speech synthesis is used. |

Token scopes: classic token with `repo`, or a fine-grained token with **Contents** and **Pull requests** read/write.

### 3. Run

```bash
npm run dev
```

Open http://localhost:3000, paste a GitHub repository URL, and start the analysis.

## GitHub App setup (sign-in and private repositories)

Only needed if you want the "Connect GitHub" repository picker.

1. In GitHub, go to **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Set **Homepage URL** to your site, and **Callback URL** to:
   ```text
   https://<your-domain>/api/auth/github/callback
   ```
   For local development use `http://localhost:3000/api/auth/github/callback`.
3. Enable **Request user authorization (OAuth) during installation**.
4. Permissions: **Contents** (read/write) and **Pull requests** (read/write), plus **Metadata** (read).
5. Generate a **Client secret** and a **private key** from the app page.
6. Add these to `.env.local` (or Vercel → Environment Variables → Production, then redeploy):

```env
GITHUB_APP_ID=<numeric App ID>
GITHUB_APP_CLIENT_ID=<Client ID, starts with Iv1.>
GITHUB_APP_CLIENT_SECRET=<client secret>
GITHUB_APP_SLUG=<your-app-slug>
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----"
```

`GITHUB_APP_PRIVATE_KEY_PATH` can point to a `.pem` file instead of pasting the key.

Never commit the `.pem` file, tokens, or secrets. Keep `github-key.pem` out of git.

## Using Necro-Docs

1. Paste a GitHub URL, or connect GitHub and pick a repository.
2. Wait for the analysis. The graph opens on **Key files**.
3. Select a node to open the **Autopsy** inspector (Overview and Source Code tabs).
4. Use search to reveal files, or switch the scope to **All files**.
5. Open **Voice Séance** and ask about a file or its blast radius.
6. On an auto-fixable finding, open **Surgical Patch** to review the diff.
7. Create a Pull Request, or download the `.patch` file and apply it with git.

## Use Necro-Docs from Kiro (MCP)

1. `npm ci`
2. Create `.env.local` (`GITHUB_TOKEN` is strongly recommended).
3. Start the app: `npm run dev`. The MCP server calls `http://localhost:3000`; override with `NECRO_API_URL`.
4. In Kiro, enable the `necro-docs` server from `.kiro/settings/mcp.json`.
5. In Kiro chat, type: **`fix owner/repo`**.

Kiro analyzes the repo, picks the most fixable file, shows findings and a diff, and asks for approval. Nothing is written until you say yes. `synthesize_patch` is never auto-approved.

MCP tools: `analyze_repo`, `get_findings`, `scan_code` (read-only, auto-approved), `synthesize_patch` (proposal only).

More prompts:

- "Analyze github.com/owner/repo with necro-docs and list the worst files."
- "Show findings for src/lib/foo.ts in owner/repo and which are auto-fixable."
- "Synthesize a patch for src/lib/foo.ts in owner/repo, show the diff, apply only after I approve."

Workflow rules: `.kiro/steering/necro-surgeon.md`.

## How Kiro was used

- **Steering** (`.kiro/steering/`): architecture contract, styling, API and workflow rules.
- **Specs** (`.kiro/specs/`): ingestion and code-rot analyzer, UI conversion, MCP server, refactor plan.
- **Hooks** (`.kiro/hooks/`): scans a saved `src` TypeScript file and reports new auto-fixable findings.
- **MCP** (`.kiro/settings/mcp.json`): exposes the analyzer to Kiro.
- **Property-based tests**: fast-check tests for line classification, import detection, concurrency, and error handling.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm start` | Run the production build |
| `npm run lint` | ESLint |
| `npm test` | Run the Vitest suite once |
| `npx tsc --noEmit` | Type check |

## Project structure

```text
src/
├── app/
│   ├── api/            ingest, seance, patch, pr, refactor, speech, auth/github
│   └── workspace/      graph workspace, Séance panel, Surgical Patch
├── components/         shared UI
└── lib/
    ├── repoAnalyzer.ts AST-aware analyzer and rot score
    ├── astScan.ts      TypeScript compiler API context scanner
    ├── graphLayout.ts  graph layout
    ├── githubPr.ts     branch and Pull Request workflow
    └── auth/           GitHub App sign-in
mcp/                    Model Context Protocol server
.kiro/                  steering, specs, hooks, MCP config
```

## Deploy to Vercel

1. Import the repository in Vercel.
2. Add the environment variables above for **Production**.
3. Set the GitHub App callback URL to `https://<your-domain>/api/auth/github/callback`.
4. Deploy. After changing any variable, **redeploy**: old deployments do not see new values.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `NOT_CONFIGURED` on connect | `GITHUB_APP_CLIENT_ID` or `GITHUB_APP_CLIENT_SECRET` is missing in the deployment. Names must match exactly. Redeploy. |
| GitHub 404 on authorize | `GITHUB_APP_CLIENT_ID` is wrong. Use the Client ID (`Iv1...`), not the App ID. |
| "GitHub sign-in failed" | Wrong client secret, callback URL mismatch, or OAuth during installation is disabled. Check Vercel runtime logs for `[github] sign-in failed:`. |
| GitHub rate limit errors | Set `GITHUB_TOKEN`. |
| No AI explanations | Set `GEMINI_API_KEY` or `OPENAI_API_KEY`. Static analysis still works. |

## Security

- Repositories are read through the GitHub API and are never cloned or executed.
- Tokens stay server-side, or are sent once from the PR dialog. They are never logged.
- Installations are stored in a signed, HTTP-only cookie.
- The PR route refuses to proceed if the GitHub file changed since analysis.

## License

See [LICENSE](./LICENSE).
