# Design: Refactor Plan

## Overview

```text
Inspector (structural finding)
→ RefactorPlan.tsx  "Plan refactor"
→ POST /api/refactor { path, code, importedBy, dependencies }
→ scanSource → structural targets (static, !isPatchable)
→ configuredProvider() from src/lib/aiProvider.ts (shared with /api/patch)
→ parsePlan() validates and grounds the reply (one retry)
→ fallbackPlan() when there is no provider or no accepted reply
→ { plan, provider, message? }
→ ordered steps, tests, risks, acceptance, Copy plan (Markdown)
```

## Components

- `src/lib/aiProvider.ts`: `Ask`, `chatProvider`, `geminiProvider`, `configuredProvider`, moved unchanged out of `src/app/api/patch/route.ts`. Both routes import it.
- `src/lib/refactorPlan.ts`: pure helpers.
  - `structuralTargets(findings)`: static findings where `isPatchable()` is false.
  - `planPrompt(path, code, targets, dependencies, importedBy, feedback)`.
  - `parsePlan(text, lineCount, targets)`: returns `{ plan }` or `{ reason }`. Strips code fences, bounds lengths (summary 600, title 120, detail 600, list items 300, steps 6, tests/acceptance 6, risks 5), drops invalid line ranges, and requires one step within 15 lines of a target line when any target has a line.
  - `fallbackPlan(path, targets, importedBy)`: deterministic plan from the findings.
  - `planToMarkdown(path, plan)`: used by Copy plan.
- `src/app/api/refactor/route.ts`: validation, scan, provider, retry, fallback. Never returns code.
- `src/app/workspace/RefactorPlan.tsx`: client component rendered by `SurgicalPatch` when the file has a structural finding.

## Plan quality (Requirement 6)

- `planPrompt` numbers lines (`123| code`). Files over 500 lines or 40,000 characters get an outline of top-level declarations (regex on unindented declaration lines) and excerpts of 25 lines around each finding line, merged and capped at 400 lines. This keeps the prompt small enough to answer within the 60 s timeout.
- Each step may carry `verify`: the test or scanner result that confirms it.
- `parsePlan` also rejects a step whose `lines` span more than 200 lines, and a step whose title or detail describes deferred work. The reason goes back to the model for the one retry.
- `fallbackPlan` uses `[first, last]` only when the finding's lines fit in 200 lines; otherwise `[first, first]` with "Also at lines …" in the detail.

## Response

```ts
interface RefactorResponse {
  plan: RefactorPlan | null;
  provider: 'ai' | 'static-fallback';
  message?: string;
}
```

## Testing

`src/app/api/refactor/route.test.ts` with a stubbed provider: grounded AI plan accepted and bounded; ungrounded reply retried then replaced by the fallback; no provider gives the fallback; no structural finding gives `plan: null` without a provider call; invalid input gives 400/413. `src/lib/refactorPlan.test.ts` covers `parsePlan` line-range dropping and `planToMarkdown`. The existing `/api/patch` tests confirm the provider move changed nothing.
