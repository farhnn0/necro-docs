---
inclusion: always
---

# Necro Surgeon: fix a repo with the necro-docs MCP tools

## Quick command

When the user says **"fix owner/repo"** (or "perbaiki owner/repo", or just pastes a GitHub URL and asks to fix or analyze it), run the whole flow below without asking which tool to use. If the user gave no repo, ask once: "Repo mana? (owner/repo)".

1. Check the Next app is up (`http://localhost:3000`). If a tool fails to connect, tell the user to run `npm run dev` and stop.
2. `analyze_repo`, then pick the file with the highest `patchableCount` (if all are 0, say nothing is auto-fixable and list the top files with a refactor plan instead).
3. `get_findings` for that file. Show a short list: line, kind, "auto-fixable" or "manual refactor", plus who imports the file.
4. `synthesize_patch { repoUrl, path }`. Show `summary`, a diff of `patchedCode`, and `verification.status`. End with: "Terapkan perubahan ini? (ya/tidak)".
5. Only after the user says yes: apply the change, `scan_code` the file to confirm the finding is gone, then run the related `npx vitest --run <file>.test.ts` if one exists.
6. Report in 2 to 3 lines: fixed, remaining, tests.

Tools: `analyze_repo`, `get_findings`, `scan_code` (auto-approved, read-only); `synthesize_patch` (proposal only, never auto-approved).

## Rules

- Patch only findings with `patchable: true` (secret, eval, empty-catch, default-catch, unsafe-html, ts-ignore, any).
- Structural findings (long-function, duplicate, nesting, branch, coupling): explain the cause and propose a plan. Do not refactor unless the user asks.
- Never change exported names, signatures, or module paths; callers in `importedBy` rely on them.
- `verification.aiOutputUnverified: true` means the rescan did not confirm the change; say so.
- A `patchedCode` is a proposal. Never write it without the user's yes.
- Never log or commit tokens (`GITHUB_TOKEN`, AI keys).
- For local or unpushed code use `scan_code` and `synthesize_patch { path, code }`.
