# Requirements Document

## Introduction

Surgical Patch only fixes findings a local edit can resolve (`isPatchable`). Structural findings (size, nesting, duplication, branching, coupling, debt, monolith) currently end with "Nothing here can be fixed by a local edit", which is a dead end. This feature adds a Refactor Plan: an AI-written, evidence-grounded plan for structural findings, with a deterministic fallback when no AI provider is available. A plan never changes code.

## Glossary

- **Structural_Finding**: A static finding (`source: "static"`) for which `isPatchable()` is false.
- **Refactor_Plan**: `{ summary, steps[], tests[], risks[], acceptance[] }`, where each step has a `title`, a `detail`, and optional `lines: [start, end]`.
- **Plan_Endpoint**: `POST /api/refactor`.
- **AI_Provider**: The provider already configured for `/api/patch` (OpenCode-compatible, Gemini, or OpenAI).

## Requirements

### Requirement 1: Plan endpoint

**User Story:** As an engineer, I want a refactor plan for structural findings, so that I know how to fix what Surgical Patch cannot.

#### Acceptance Criteria

1. THE Plan_Endpoint SHALL accept `{ path, code, dependencies?, importedBy? }` with the same limits as `/api/patch` (path at most 500 characters, code at most 100,000 characters).
2. THE Plan_Endpoint SHALL scan the submitted code with `scanSource` and SHALL plan only for Structural_Findings; it SHALL NOT accept findings from the client.
3. WHEN there is no Structural_Finding, THE Plan_Endpoint SHALL return `plan: null` with a clear message and SHALL NOT call the AI_Provider.
4. THE Plan_Endpoint SHALL use the same AI_Provider selection as `/api/patch` and SHALL NOT duplicate provider code.
5. THE Plan_Endpoint SHALL never return or modify the file content.

### Requirement 2: Grounded AI plan

**User Story:** As an engineer, I want the plan to refer to this file's real code, so that I can follow it without guessing.

#### Acceptance Criteria

1. THE prompt SHALL include the file, the structural findings with their lines, the importing files, and the installed packages.
2. THE prompt SHALL require small, separately testable steps, unchanged exported names and signatures, no new packages, and a test plan.
3. THE Plan_Endpoint SHALL accept an AI reply only when it is valid JSON with a non-empty summary and 1 to 6 steps, and at least one step references lines within 15 lines of a structural finding.
4. THE Plan_Endpoint SHALL drop step line ranges outside the file and SHALL bound all text lengths and list sizes.
5. WHEN a reply is rejected, THE Plan_Endpoint SHALL retry once with the rejection reason.

### Requirement 6: Clean, debt-free plans

**User Story:** As an engineer, I want every step to finish its own work, so that following the plan leaves no new technical debt.

#### Acceptance Criteria

1. THE prompt SHALL number every code line it sends, and each step SHALL cover one contiguous block of at most 200 lines with one change: one extraction, one split, or one simplification.
2. THE prompt SHALL require each step to remove the moved or replaced code in the same step, to leave no TODO, shim, duplicate, or dead code, and to name a check (a test or a scanner result) that confirms it.
3. THE prompt SHALL forbid changing a deliberate, commented catch block unless the step names the specific unexpected error it could hide.
4. THE Plan_Endpoint SHALL reject a reply in which a step spans more than 200 lines or describes deferred work (TODO, FIXME, HACK, temporary, for now, workaround), and SHALL retry once with that reason.
5. WHEN the file has more than 500 lines or 40,000 characters, THE prompt SHALL send a numbered outline of top-level declarations plus numbered excerpts around each finding instead of the whole file.
6. THE fallback SHALL give a step a line range only when the finding's lines fit in one block of at most 200 lines; otherwise it SHALL use the first line and list the other lines in the detail.

### Requirement 3: Deterministic fallback

**User Story:** As an engineer without an AI key, I still want a usable plan.

#### Acceptance Criteria

1. WHEN no AI_Provider is configured, the provider fails, or both attempts are rejected, THE Plan_Endpoint SHALL return a plan built from the scanner findings' `text`, `suggestion`, and lines, marked `provider: "static-fallback"`.
2. THE fallback SHALL name the importing files as a risk when there are any.

### Requirement 4: Refactor Plan in the workspace

**User Story:** As a workspace user, I want to open the plan from the inspector, so that a structural finding is no longer a dead end.

#### Acceptance Criteria

1. WHEN the selected file has at least one Structural_Finding, THE inspector SHALL offer a "Plan refactor" action next to Surgical Patch.
2. THE plan view SHALL show the summary, ordered steps with line ranges, tests, risks, acceptance criteria, and whether the plan is AI-written or static.
3. THE plan view SHALL offer "Copy plan" as Markdown and SHALL NOT offer to apply anything.
4. THE plan view SHALL announce loading and errors with `role="status"` and `role="alert"` and SHALL be keyboard accessible.

### Requirement 5: Kiro workflow

**User Story:** As a Kiro user, I want the same behaviour when nothing is auto-fixable.

#### Acceptance Criteria

1. THE `necro-surgeon` steering SHALL tell Kiro to write a Refactor_Plan with the same sections when a file has no patchable finding, and to edit code only one approved step at a time, followed by `scan_code` and the related tests.
2. THE MCP server SHALL keep exactly four tools.
