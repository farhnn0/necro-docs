import { isPatchable, type RepoFinding } from '@/lib/types';

/** A plan for structural findings. It describes changes; it never contains or applies them. */
export interface RefactorStep {
  title: string;
  detail: string;
  /** Inclusive 1-based line range in the planned file. */
  lines?: [number, number];
  /** The test or scanner result that confirms this step is done. */
  verify?: string;
}

export interface RefactorPlan {
  summary: string;
  steps: RefactorStep[];
  tests: string[];
  risks: string[];
  acceptance: string[];
}

export type PlanProvider = 'ai' | 'static-fallback';

/** A step must touch code this close to a structural finding, or the plan is about something else. */
const GROUNDING_REACH_LINES = 15;
/** One step changes one contiguous block; a wider range means several changes folded into one step. */
export const MAX_STEP_SPAN = 200;
/** Above these sizes the model gets an outline and excerpts instead of the whole file, so it answers in time. */
const FULL_FILE_MAX_LINES = 500;
const FULL_FILE_MAX_CHARS = 40_000;
const EXCERPT_CONTEXT_LINES = 25;
const EXCERPT_MAX_LINES = 400;
const OUTLINE_MAX_ENTRIES = 80;
const LIMITS = { summary: 600, title: 120, detail: 600, verify: 200, item: 300, steps: 6, tests: 6, risks: 5, acceptance: 6 } as const;
/** Acceptance wording nobody can check ("easier to follow"); such items are dropped. */
const UNCHECKABLE = /\b(significantly|easier|cleaner|better|more readable|readability|maintainab\w*|improv\w*)\b/i;
/** Wording that leaves work for later; a step that says it is not finished. */
const DEFERRED_WORK = /\b(TODO|FIXME|HACK|temporar(?:y|ily)|for now|workaround|quick fix)\b/i;
// shortcut: unindented declaration lines only (no methods, no Go receivers); upgrade to the TypeScript AST if outlines miss too much.
const DECLARATION = /^(export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var|def|func)\s+([A-Za-z_$][\w$]*)/;
const RE_EXPORT = /\bre-?export/i;
// shortcut: a sentence with a negation is read as ruling the debt out ("leave no TODO", "do not re-export"), so "X, not Y, plus a temporary shim" slips through; upgrade if such plans show up.
const NEGATED = /\b(no|not|never|without|instead of|rather than|remov\w+|delet\w+)\b/i;
/** The sentences of a step that state what it does, without the ones that say what it avoids or removes. */
const claims = (words: string): string => words.split(/[.;]\s+/).filter((sentence) => !NEGATED.test(sentence)).join('. ');

/** Top-level names declared without `export`: moving one is fine, re-exporting it grows the public API. */
export function privateDeclarations(code: string): Set<string> {
  // shortcut: JS/TS only; Python and Go have no `export` keyword, so their names are never treated as private here.
  return new Set(code.split(/\r?\n/).flatMap((line) => {
    const match = DECLARATION.exec(line);
    return match && !match[1] && !/^(def|func)\s/.test(line) ? [match[2]] : [];
  }));
}

/** Findings a local edit cannot fix: the scanner's own, not model observations. */
export const structuralTargets = (findings: RepoFinding[]): RepoFinding[] =>
  findings.filter((finding) => finding.source === 'static' && !isPatchable(finding));

const numbered = (lines: string[], from: number, to: number) =>
  lines.slice(from - 1, to).map((line, i) => `${from + i}| ${line}`).join('\n');

/** The whole numbered file when it is small; otherwise an outline plus numbered excerpts around each finding. */
export function codeContext(code: string, targets: RepoFinding[]): string {
  const lines = code.split(/\r?\n/);
  if (lines.length <= FULL_FILE_MAX_LINES && code.length <= FULL_FILE_MAX_CHARS) {
    return `File content (every line is numbered):\n<<<FILE\n${numbered(lines, 1, lines.length)}\nFILE`;
  }
  const outline = lines.flatMap((line, i) => (DECLARATION.test(line) ? [`L${i + 1} ${line.trim().slice(0, 120)}`] : [])).slice(0, OUTLINE_MAX_ENTRIES);
  const windows = targets.flatMap((finding) => finding.lines.slice(0, 8))
    .sort((a, b) => a - b)
    .reduce<Array<[number, number]>>((merged, line) => {
      const start = Math.max(1, line - EXCERPT_CONTEXT_LINES);
      const end = Math.min(lines.length, line + EXCERPT_CONTEXT_LINES);
      const last = merged[merged.length - 1];
      if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
      return merged;
    }, []);
  let budget = EXCERPT_MAX_LINES;
  const excerpts = windows.flatMap(([start, end]) => {
    if (budget <= 0) return [];
    const stop = Math.min(end, start + budget - 1);
    budget -= stop - start + 1;
    return [numbered(lines, start, stop)];
  });
  return `The file has ${lines.length} lines, so you see an outline and the code around each finding, not the whole file. Plan only from what is shown.
Top-level declarations:
${outline.join('\n') || '(none found)'}

Code around the findings (numbered, "..." separates excerpts):
<<<EXCERPTS
${excerpts.join('\n...\n')}
EXCERPTS`;
}

export function planPrompt(path: string, code: string, targets: RepoFinding[], dependencies: string[], importedBy: string[], feedback: string | null): string {
  const lines = code.split(/\r?\n/);
  const findings = targets.map((finding) => {
    const at = finding.line === null ? 'whole file' : `line ${finding.line}${finding.lines.length > 1 ? ` (also ${finding.lines.slice(1, 8).join(', ')})` : ''}`;
    const snippet = finding.line === null ? '' : `: \`${(lines[finding.line - 1] ?? '').trim().slice(0, 160)}\``;
    return `- [${finding.kind}] ${at}${snippet}\n  Problem: ${finding.text}\n  Scanner suggestion: ${finding.suggestion}`;
  });
  return `You are planning a refactor of one file in an existing repository. Do not write the refactored code. Write a plan a developer can follow step by step, where every step leaves the code cleaner and finished.
File: ${path} (${lines.length} lines)
Files that import this file (they rely on its current exports): ${importedBy.length ? importedBy.join(', ') : 'none known'}
Packages installed in this repository: ${dependencies.length ? dependencies.join(', ') : 'unknown'}

Structural findings to address:
${findings.join('\n')}
${feedback ? `\nYour previous answer was rejected: ${feedback} Answer again and avoid that problem.\n` : ''}
${codeContext(code, targets)}

Return JSON only: {"summary":"1-2 sentences: the root cause and the overall approach","steps":[{"title":"short imperative title","detail":"what to change, naming the real functions, variables and line numbers shown above","lines":[start,end],"verify":"the test or scanner result that proves this step is done"}],"tests":["test to add or run"],"risks":["what could break and why"],"acceptance":["observable, checkable condition"]}.
Rules for steps:
- 1 to ${LIMITS.steps} steps, smallest and safest first. If behaviour is not covered by tests, step 1 adds a test that pins the current behaviour.
- One change per step: one extraction, one function split, or one simplification. Never move several unrelated functions in one step.
- "lines" is one contiguous block of at most ${MAX_STEP_SPAN} lines: the code that step changes, using the line numbers shown above. Never give a range that covers several places, such as the first and last of several catch blocks.
- If a finding repeats in several places, make a separate step per place, or give the first place as "lines" and name the other lines in "detail".
- To split a large file, each step moves one function (or a few adjacent declarations) to one sibling module, with "lines" set to that function's own range from the declaration list.
- If the work needs more than ${LIMITS.steps} steps, plan the first ${LIMITS.steps} and say in "summary" what follows.
Rules against new debt:
- Each step is complete: it deletes the code it moved or replaced, and leaves no TODO, FIXME, temporary code, compatibility shim, duplicate, or dead code.
- Re-export from the original file only names that are already exported (their declaration line starts with "export"), so existing imports keep working. A private helper that moves is imported by the original file, never re-exported: do not grow the public API.
- Keep exported names, signatures, return shapes and module paths unchanged; the importing files above depend on them.
- Do not add packages or new abstractions (base classes, factories, registries, options). Prefer a plain helper function in this file or one sibling module.
- Do not change a deliberate catch block that has a comment explaining it, unless the step names the specific unexpected error it could hide and how the step handles it.
- Address only the listed findings. Do not suggest renames, formatting, or style changes.
- Each "acceptance" item must be checkable: a test passes, the scanner no longer reports a named finding, or a file or function is under a stated size.`;
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const texts = (value: unknown, maxItems: number): string[] =>
  Array.isArray(value) ? [...new Set(value.map((item) => text(item, LIMITS.item)).filter(Boolean))].slice(0, maxItems) : [];

function lineRange(value: unknown, lineCount: number): [number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isInteger)) return undefined;
  const [start, end] = value as [number, number];
  return start >= 1 && start <= end && end <= lineCount ? [start, end] : undefined;
}

/** Why a step cannot stay in a clean plan, or null when it can. */
function stepProblem(step: RefactorStep, index: number, privateNames: ReadonlySet<string>, debtLines: number[]): string | null {
  if (step.lines && step.lines[1] - step.lines[0] + 1 > MAX_STEP_SPAN) {
    const [start, end] = step.lines;
    return `step ${index + 1} spans lines ${start}-${end} (${end - start + 1} lines, max ${MAX_STEP_SPAN}); split it so each step changes one contiguous block.`;
  }
  const words = `${step.title} ${step.detail}`;
  const stated = claims(words);
  // A step on a debt finding's own line names the existing TODO it resolves; that is not new debt.
  const resolvesDebt = step.lines !== undefined && debtLines.some((line) => line >= step.lines![0] && line <= step.lines![1]);
  const word = resolvesDebt ? undefined : stated.match(DEFERRED_WORK)?.[0];
  if (word) return `step ${index + 1} leaves deferred work ("${word}"); every step must be complete and leave no new debt.`;
  if (RE_EXPORT.test(stated)) {
    const leaked = [...privateNames].filter((name) => new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(words));
    if (leaked.length) return `step ${index + 1} re-exports ${leaked.join(', ')}, which ${leaked.length === 1 ? 'is' : 'are'} not exported today; import ${leaked.length === 1 ? 'it' : 'them'} in the original file instead of growing the public API.`;
  }
  return null;
}

/**
 * Validates and bounds a model reply. Out-of-file ranges are dropped. A plan is rejected when no step touches a
 * finding, when a step folds several changes into one wide range, or when a step leaves deferred work.
 * With `salvage` (the last attempt), the offending steps are removed instead and `dropped` says why.
 */
export function parsePlan(
  reply: string,
  lineCount: number,
  targets: RepoFinding[],
  salvage = false,
  privateNames: ReadonlySet<string> = new Set(),
): { plan: RefactorPlan; dropped: string[] } | { reason: string } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(reply.replace(/^\s*```(?:json)?\s*/i, '').replace(/```\s*$/, '')) as Record<string, unknown>;
  } catch {
    return { reason: 'the reply was not the requested JSON.' };
  }
  if (parsed === null || typeof parsed !== 'object') return { reason: 'the reply was not the requested JSON.' };
  const summary = text(parsed.summary, LIMITS.summary);
  let steps: RefactorStep[] = (Array.isArray(parsed.steps) ? parsed.steps : []).flatMap((step) => {
    if (step === null || typeof step !== 'object') return [];
    const s = step as Record<string, unknown>;
    const title = text(s.title, LIMITS.title);
    const detail = text(s.detail, LIMITS.detail);
    if (!title || !detail) return [];
    const lines = lineRange(s.lines, lineCount);
    const verify = text(s.verify, LIMITS.verify);
    return [{ title, detail, ...(lines ? { lines } : {}), ...(verify ? { verify } : {}) }];
  }).slice(0, LIMITS.steps);
  if (!summary) return { reason: 'the summary was empty.' };
  const debtLines = targets.flatMap((finding) => (finding.kind === 'debt' ? finding.lines : []));
  const problems = steps.map((step, i) => stepProblem(step, i, privateNames, debtLines));
  // Two steps may not move the same lines into different places; the later claim loses.
  for (let i = 0; i < steps.length; i++) {
    for (let j = i + 1; j < steps.length; j++) {
      const [a, b] = [steps[i].lines, steps[j].lines];
      if (a && b && a[0] <= b[1] && b[0] <= a[1] && problems[i] === null && problems[j] === null) {
        problems[j] = `steps ${i + 1} and ${j + 1} both cover lines ${Math.max(a[0], b[0])}-${Math.min(a[1], b[1])}; each step must change a different block.`;
      }
    }
  }
  const firstProblem = problems.find((problem) => problem !== null);
  if (firstProblem && !salvage) return { reason: firstProblem };
  const dropped = problems.filter((problem): problem is string => problem !== null);
  steps = steps.filter((_, i) => problems[i] === null);
  if (steps.length === 0) return { reason: firstProblem ?? 'there were no steps with a title and a detail.' };
  const anchors = targets.flatMap((finding) => finding.lines);
  const grounded = anchors.length === 0 || steps.some((step) => step.lines
    && anchors.some((line) => line >= step.lines![0] - GROUNDING_REACH_LINES && line <= step.lines![1] + GROUNDING_REACH_LINES));
  if (!grounded) return { reason: `no step's "lines" are near a listed finding (lines ${anchors.slice(0, 8).join(', ')}).` };
  return {
    plan: {
      summary,
      steps,
      tests: texts(parsed.tests, LIMITS.tests),
      risks: texts(parsed.risks, LIMITS.risks),
      acceptance: [...texts(parsed.acceptance, LIMITS.acceptance).filter((item) => !UNCHECKABLE.test(item) && !/existing tests pass/i.test(item)), 'Existing tests pass.']
        .filter((item, i, all) => all.indexOf(item) === i)
        .slice(0, LIMITS.acceptance),
    },
    dropped,
  };
}

/** Deterministic plan from the scanner's own findings, used when no model answer is accepted. */
export function fallbackPlan(path: string, targets: RepoFinding[], importedBy: string[]): RefactorPlan {
  const file = path.split('/').pop() ?? path;
  return {
    summary: `${targets.length} structural finding${targets.length === 1 ? '' : 's'} in ${file} need a planned refactor. This plan comes from the scanner's suggestions, not from an AI reading of the code.`,
    steps: targets.slice(0, LIMITS.steps).map((finding) => {
      const step: RefactorStep = { title: text(finding.text, LIMITS.title), detail: text(finding.suggestion, LIMITS.detail), verify: 'The Necro-Docs rescan no longer reports this finding and the related tests pass.' };
      if (finding.line === null) return step;
      const all = finding.lines.length ? finding.lines : [finding.line];
      const first = Math.min(...all);
      const last = Math.max(...all);
      // Repeated findings far apart are separate places, not one block: keep the first and name the rest.
      if (last - first + 1 <= MAX_STEP_SPAN) return { ...step, lines: [first, last] };
      const others = all.filter((line) => line !== first).slice(0, 8);
      return { ...step, lines: [first, first], detail: text(`${step.detail} Also at lines ${others.join(', ')}; handle each place separately.`, LIMITS.detail) };
    }),
    tests: [
      `Before changing ${file}, add or run tests that pin its current behaviour.`,
      'After each step, run the related tests and rescan the file with Necro-Docs.',
    ],
    risks: importedBy.length
      ? [`${importedBy.length} file${importedBy.length === 1 ? '' : 's'} import this one (${importedBy.slice(0, 5).join(', ')}${importedBy.length > 5 ? ', …' : ''}); keep exported names and signatures unchanged.`]
      : ['No importing files are known; still keep exported names and signatures unchanged.'],
    acceptance: [
      'Exported names, signatures and behaviour are unchanged.',
      'Existing tests pass.',
      ...targets.slice(0, 3).map((finding) => text(`The scanner no longer reports: ${finding.text}`, LIMITS.item)),
    ],
  };
}

export function planToMarkdown(path: string, plan: RefactorPlan, provider: PlanProvider): string {
  const list = (items: string[]) => (items.length ? items.map((item) => `- ${item}`).join('\n') : '- None');
  return [
    `# Refactor plan: ${path}`,
    '',
    `_${provider === 'ai' ? 'AI-written plan, grounded on scanner findings' : 'Static plan from scanner findings'}. A plan only: nothing was changed._`,
    '',
    plan.summary,
    '',
    '## Steps',
    ...plan.steps.map((step, i) => [
      `${i + 1}. **${step.title}**${step.lines ? ` (lines ${step.lines[0]}–${step.lines[1]})` : ''}`,
      `   ${step.detail}`,
      ...(step.verify ? [`   Check: ${step.verify}`] : []),
    ].join('\n')),
    '',
    '## Tests',
    list(plan.tests),
    '',
    '## Risks',
    list(plan.risks),
    '',
    '## Done when',
    list(plan.acceptance),
    '',
  ].join('\n');
}
