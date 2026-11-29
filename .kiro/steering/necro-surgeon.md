---
inclusion: always
---

# Necro Surgeon: fix a repo with the necro-docs MCP tools

## Quick command

When the user says **"fix owner/repo"** (or "perbaiki owner/repo", or just pastes a GitHub URL and asks to fix or analyze it), run the whole flow below without asking which tool to use. If the user gave no repo, ask once: "Repo mana? (owner/repo)".

1. Check the Next app is up (`http://localhost:3000`). If a tool fails to connect, tell the user to run `npm run dev` and stop.
2. `analyze_repo`, then pick the file with the highest `patchableCount`. If all are 0, say nothing is auto-fixable and follow **Refactor plan** below for the highest-score file.
3. `get_findings` for that file. Show a short list: line, kind, "auto-fixable" or "manual refactor", plus who imports the file.
4. `synthesize_patch { repoUrl, path }`. Show `summary`, a diff of `patchedCode`, and `verification.status`. End with: "Terapkan perubahan ini? (ya/tidak)".
5. Only after the user says yes: apply the change, `scan_code` the file to confirm the finding is gone, then run the related `npx vitest --run <file>.test.ts` if one exists.
6. Report in 2 to 3 lines: fixed, remaining, tests.

Tools: `analyze_repo`, `get_findings`, `scan_code` (auto-approved, read-only); `synthesize_patch` (proposal only, never auto-approved).

## Refactor plan (findings with `patchable: false`)

Use this when the user asks for a refactor plan, or when a file has no patchable finding.

1. `get_findings` for the file. Read the file (local checkout, or ask the user to open it) so the plan names real functions and lines.
2. Write the plan with these sections, the same as the web "Plan refactor" view:
   - **Summary**: root cause and approach, 1 to 2 sentences.
   - **Steps**: 1 to 6, smallest first, each with lines `Lstart–end` and the real symbols. Each step keeps the code working and is testable on its own. If behaviour is untested, step 1 pins it with a test.
   - **Tests**, **Risks** (name the files in `importedBy`), **Done when**.
3. Ask: "Kerjakan langkah 1? (ya/tidak)". Edit code only for the approved step, then `scan_code` the file and run the related tests. Report, then ask before the next step.

Plan rules (no new debt):
- One change per step (one extraction, split, or simplification), one contiguous block of at most 200 lines. A finding that repeats far apart gets one step per place.
- Each step is finished when done: delete the moved or replaced code in the same step. No TODO, FIXME, temporary code, shim, duplicate, or dead code. One re-export from the original file is allowed only to keep existing imports working.
- No new packages or abstractions (base classes, factories, registries, options); prefer a plain helper in the same file or one sibling module.
- Leave a deliberate, commented catch block alone unless you name the specific unexpected error it could hide.
- Each step names its check: a test that passes, or the scanner no longer reporting a named finding.

## Rules

- Patch only findings with `patchable: true` (secret, eval, empty-catch, default-catch, unsafe-html, ts-ignore, any).
- Structural findings (long-function, duplicate, nesting, branch, coupling): explain the cause and propose a plan. Do not refactor unless the user asks.
- Never change exported names, signatures, or module paths; callers in `importedBy` rely on them.
- `verification.aiOutputUnverified: true` means the rescan did not confirm the change; say so.
- A `patchedCode` is a proposal. Never write it without the user's yes.
- Never log or commit tokens (`GITHUB_TOKEN`, AI keys).
- For local or unpushed code use `scan_code` and `synthesize_patch { path, code }`.
