# NecroDocs Demo Video Script

## Target

- **Duration:** 90–120 seconds, maximum 3 minutes
- **Audience:** Judges and developers unfamiliar with the project
- **Goal:** Show how NecroDocs finds code rot, identifies safe fixes, and verifies an approved patch
- **Format:** Short clips, jump cuts, no setup screens, no music

## Before Recording

- Start with the app already running and the workspace already visible.
- Confirm Kiro is connected to the `necro-docs` MCP server.
- Prepare one repository and one file with a `patchable: true` finding such as `eval`, `empty-catch`, `any`, or `unsafe-html`.
- Verify the complete flow once before recording:

```text
analyze_repo
→ get_findings
→ synthesize_patch
→ review diff
→ approve
→ apply
→ scan_code
→ related test
```

- Do not show `.env.local`, tokens, installation, login, or loading screens.
- Use a public repository or a private repository whose access is already verified.
- Record each section as a separate clip so failed takes can be replaced.

## Story

NecroDocs turns an unfamiliar GitHub repository into an evidence-backed code fix. It separates safe automatic fixes from structural problems that need a manual refactor. Every patch is reviewed by the user and scanned again after it is applied.

## Shot List and Script

### 0–10 seconds: Show the result first

**Screen:** The NecroDocs workspace is already open. Show the repository graph and a selected finding.

**On-screen text:**

```text
From GitHub repository to verified code fix
```

**Voice-over:**

> NecroDocs turns an unfamiliar GitHub repository into an evidence-backed code fix.

Do not show setup, terminal commands, login, or loading.

### 10–25 seconds: Show the problem

**Screen:** Select a file with a finding.

Show:

```text
Finding: eval
Line: 12
Auto-fixable
Imported by: ...
```

**Voice-over:**

> NecroDocs shows the exact file, line, evidence, and whether the finding is safe to patch. Structural findings remain manual refactors instead of being changed blindly.

### 25–45 seconds: Show the Kiro MCP workflow

**Screen:** Kiro chat. Paste this prompt instead of typing it slowly:

```text
Fix owner/repo.
Analyze the repository, inspect the most fixable file, and prepare a patch.
Do not apply anything until I approve the diff.
```

**Screen:** Cut directly to the tool results:

```text
analyze_repo
get_findings
synthesize_patch
```

**Voice-over:**

> From Kiro, one command runs the NecroDocs workflow: analyze the repository, inspect the findings, and prepare a context-aware patch.

Do not explain JSON or MCP configuration during the demo.

### 45–75 seconds: Show the patch and verification

**Screen:** Show a clear diff:

```diff
- return eval(input);
+ return JSON.parse(input);
```

Show the verification panel:

```text
verification: verified-change
fixed: 1
remaining: 0
```

If applicable, also show:

```text
provider: static-fallback
```

**Voice-over:**

> The patch uses the file's repository context, including imports and dependencies. The server rescans the result before calling it verified.

### 75–90 seconds: Ask for approval

**Screen:** Kiro asks:

```text
Apply this change? (yes/no)
```

Paste:

```text
yes, apply it
```

**Voice-over:**

> The patch is never applied automatically. Kiro waits for my approval.

### 90–110 seconds: Verify the result

**Screen:** Show the post-apply scan and test result:

```text
Finding fixed
No new patchable findings
Test passed
```

If no related test exists, show:

```text
No related test found
Rescan passed
```

**Voice-over:**

> After approval, the file is scanned again and the related test is run. This closes the loop from discovery to verified repair.

### 110–120 seconds: Close

**Screen:** Return to the workspace overview.

**On-screen text:**

```text
Find the rot.
Understand the blast radius.
Patch only what is safe.
Verify the result.
```

**Voice-over:**

> NecroDocs helps developers understand legacy code before changing it, then makes only safe changes reviewable and verifiable.

End immediately. Do not add a long team story or setup explanation.

## Recommended YouTube Title

```text
NecroDocs: From GitHub Code Rot to Verified Fixes
```

## YouTube Description

```text
NecroDocs is an AI codebase archaeologist for unfamiliar GitHub repositories. It maps code structure, surfaces evidence-backed findings, shows blast radius and file context, and creates verified patch proposals through Kiro MCP. Structural issues remain manual refactors, while only safe findings are marked auto-fixable. Every patch requires user approval and is rescanned afterward.
```

## Final Upload Checklist

- [ ] Video is public on YouTube.
- [ ] Video is under three minutes.
- [ ] The working product appears within the first 10–15 seconds.
- [ ] No setup, sign-up, installation, or load-time footage appears.
- [ ] No tokens, `.env.local`, or private credentials appear.
- [ ] No unlicensed music or trademarks appear.
- [ ] Long prompts and code are pasted or shown through jump cuts.
- [ ] The diff and verification status are readable.
- [ ] The approval step is visible.
- [ ] The post-apply scan and test result are visible.
- [ ] The video is watchable from an incognito window.
