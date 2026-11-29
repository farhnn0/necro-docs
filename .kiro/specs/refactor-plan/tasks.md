# Implementation Plan: Refactor Plan

## Tasks

- [x] 1. Shared AI provider
  - [x] 1.1 Move `Ask`, `chatProvider`, `geminiProvider`, and `configuredProvider` from `src/app/api/patch/route.ts` to `src/lib/aiProvider.ts` unchanged and import them in the patch route.
    - _Requirements: 1.4_
- [x] 2. Plan helpers and endpoint
  - [x] 2.1 Add `src/lib/refactorPlan.ts` with `structuralTargets`, `planPrompt`, `parsePlan`, `fallbackPlan`, and `planToMarkdown`.
    - _Requirements: 1.2, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2_
  - [x] 2.2 Add `POST /api/refactor` with validation, server-side scan, one retry, and fallback; never return code.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.5, 3.1_
  - [x] 2.3 Tests for the endpoint and helpers.
    - _Requirements: 1.3, 2.3, 2.4, 2.5, 3.1_
- [x] 3. Workspace UI
  - [x] 3.1 Add `RefactorPlan.tsx` and render it from `SurgicalPatch` when the file has a structural finding.
    - _Requirements: 4.1, 4.2, 4.3, 4.4_
- [x] 4. Kiro workflow
  - [x] 4.1 Update `.kiro/steering/necro-surgeon.md` for the structural flow; keep four MCP tools.
    - _Requirements: 5.1, 5.2_
- [x] 6. Plan quality tuning
  - [x] 6.1 Numbered lines, outline and excerpts for large files, stricter prompt rules, optional `verify` per step.
    - _Requirements: 6.1, 6.2, 6.3, 6.5_
  - [x] 6.2 Reject oversized steps and deferred work in `parsePlan`; fix fallback line ranges; show `verify` in the UI and Markdown.
    - _Requirements: 6.4, 6.6_
  - [x] 6.3 Tests for span rejection, deferred-work rejection, excerpting, and fallback ranges.
    - _Requirements: 6.4, 6.5, 6.6_
- [x] 5. Checkpoint
  - [x] 5.1 Run `npx vitest --run`, `npx tsc --noEmit`, and `npm run build`.
