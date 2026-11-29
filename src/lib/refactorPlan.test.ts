import { describe, expect, it } from 'vitest';
import { codeContext, fallbackPlan, parsePlan, planToMarkdown, privateDeclarations, structuralTargets } from './refactorPlan';
import type { RepoFinding } from './types';

const finding = (over: Partial<RepoFinding>): RepoFinding =>
  ({ kind: 'deep-nesting', line: 20, lines: [20], text: 'Nesting depth 6', suggestion: 'Extract a helper', source: 'static', ...over }) as RepoFinding;

describe('structuralTargets', () => {
  it('keeps static non-patchable findings only', () => {
    const kinds = structuralTargets([
      finding({ kind: 'deep-nesting' }),
      finding({ kind: 'empty-catch' }),
      finding({ kind: 'ai', source: 'ai' }),
    ]).map((f) => f.kind);
    expect(kinds).toEqual(['deep-nesting']);
  });
});

describe('parsePlan', () => {
  const targets = [finding({})];
  const reply = (steps: unknown[]) => JSON.stringify({ summary: 'S', steps });

  it('accepts a grounded plan from a fenced reply and bounds text', () => {
    const result = parsePlan('```json\n' + JSON.stringify({ summary: 'x'.repeat(900), steps: [{ title: 'T', detail: 'D', lines: [18, 25] }], tests: ['a', 5, ''] }) + '\n```', 40, targets);
    expect('plan' in result && result.plan.summary.length).toBe(600);
    expect('plan' in result && result.plan.tests).toEqual(['a']);
  });

  it('drops invalid ranges and rejects a plan that never reaches a finding', () => {
    expect(parsePlan(reply([{ title: 'T', detail: 'D', lines: [1, 2] }]), 40, targets)).toHaveProperty('reason');
    expect(parsePlan(reply([{ title: 'T', detail: 'D', lines: [30, 10] }]), 40, targets)).toHaveProperty('reason');
    expect(parsePlan(reply([]), 40, targets)).toEqual({ reason: 'there were no steps with a title and a detail.' });
    expect(parsePlan('nope', 40, targets)).toEqual({ reason: 'the reply was not the requested JSON.' });
  });

  it('rejects a step that folds several changes into one wide range', () => {
    const result = parsePlan(reply([{ title: 'T', detail: 'D', lines: [10, 400] }]), 500, targets);
    expect(result).toEqual({ reason: 'step 1 spans lines 10-400 (391 lines, max 200); split it so each step changes one contiguous block.' });
  });

  it('rejects a step that leaves deferred work, and keeps verify', () => {
    expect(parsePlan(reply([{ title: 'Extract helper', detail: 'Add a temporary wrapper for now.', lines: [18, 25] }]), 40, targets))
      .toEqual({ reason: 'step 1 leaves deferred work ("temporary"); every step must be complete and leave no new debt.' });
    const ok = parsePlan(reply([{ title: 'Extract helper', detail: 'Move lines 18-25 into parseLine.', lines: [18, 25], verify: 'parse tests pass' }]), 40, targets);
    expect('plan' in ok && ok.plan.steps[0].verify).toBe('parse tests pass');
  });

  it('on the last attempt drops only the offending steps and says why', () => {
    const result = parsePlan(reply([
      { title: 'Narrow catches', detail: 'Narrow all catches.', lines: [10, 400] },
      { title: 'Extract helper', detail: 'Move lines 18-25 into parseLine.', lines: [18, 25] },
    ]), 500, targets, true);
    expect('plan' in result && result.plan.steps.map((s) => s.title)).toEqual(['Extract helper']);
    expect('plan' in result && result.dropped[0]).toMatch(/^step 1 spans lines 10-400/);
  });

  it('drops acceptance items nobody can check and always requires passing tests', () => {
    const result = parsePlan(JSON.stringify({ summary: 'S', steps: [{ title: 'T', detail: 'D', lines: [18, 25] }], acceptance: ['analyzeRepository is significantly shorter and easier to follow.', 'The scanner no longer reports deep-nesting at line 20.'] }), 40, targets);
    expect('plan' in result && result.plan.acceptance).toEqual(['The scanner no longer reports deep-nesting at line 20.', 'Existing tests pass.']);
  });

  it('rejects re-exporting a private helper but allows re-exporting an exported one', () => {
    const code = 'function isControlBrace() {}\nexport function scanSource() {}\n';
    const names = privateDeclarations(code);
    expect([...names]).toEqual(['isControlBrace']);
    const step = (detail: string) => reply([{ title: 'Move helper', detail, lines: [18, 25] }]);
    expect(parsePlan(step('Move isControlBrace to control.ts and re-export it.'), 40, targets, false, names))
      .toEqual({ reason: 'step 1 re-exports isControlBrace, which is not exported today; import it in the original file instead of growing the public API.' });
    expect(parsePlan(step('Move scanSource to scan.ts and re-export it.'), 40, targets, false, names)).toHaveProperty('plan');
  });

  it('allows a step that resolves an existing debt marker, and wording that rules debt out', () => {
    const debt = [finding({ kind: 'debt', line: 20, lines: [20], text: 'Line 20: TODO comment' })];
    expect(parsePlan(reply([{ title: 'Implement the retry', detail: 'Implement the retry the TODO at line 20 asks for.', lines: [20, 20] }]), 40, debt)).toHaveProperty('plan');
    expect(parsePlan(reply([{ title: 'Extract helper', detail: 'Move lines 18-25 into parseLine. Leave no TODO, FIXME or temporary code.', lines: [18, 25] }]), 40, targets)).toHaveProperty('plan');
    const names = new Set(['isControlBrace']);
    expect(parsePlan(reply([{ title: 'Move helper', detail: 'Move isControlBrace to control.ts and import it here; do not re-export it.', lines: [18, 25] }]), 40, targets, false, names)).toHaveProperty('plan');
  });

  it('rejects steps that claim the same lines and drops the later one on salvage', () => {
    const overlapping = reply([
      { title: 'Move scan helpers', detail: 'Move scanSource and helpers to scan.ts.', lines: [18, 30] },
      { title: 'Move matchers', detail: 'Move matchClose to match.ts.', lines: [25, 35] },
    ]);
    expect(parsePlan(overlapping, 40, targets)).toEqual({ reason: 'steps 1 and 2 both cover lines 25-30; each step must change a different block.' });
    const salvaged = parsePlan(overlapping, 40, targets, true);
    expect('plan' in salvaged && salvaged.plan.steps.map((s) => s.title)).toEqual(['Move scan helpers']);
  });

  it('removes repeated list items', () => {
    const result = parsePlan(JSON.stringify({ summary: 'S', steps: [{ title: 'T', detail: 'D', lines: [18, 25] }], risks: ['a', 'a', 'b'] }), 40, targets);
    expect('plan' in result && result.plan.risks).toEqual(['a', 'b']);
  });

  it('accepts any steps when every finding is whole-file', () => {
    expect(parsePlan(reply([{ title: 'T', detail: 'D' }]), 40, [finding({ line: null, lines: [] })])).toHaveProperty('plan');
  });
});

describe('codeContext', () => {
  it('numbers every line of a small file', () => {
    expect(codeContext('a\nb', [finding({ line: 2, lines: [2] })])).toContain('1| a\n2| b');
  });

  it('sends an outline and numbered excerpts for a large file instead of the whole file', () => {
    const lines = Array.from({ length: 900 }, (_, i) => (i === 99 ? 'export function parse() {' : `  const v${i} = ${i};`));
    const context = codeContext(lines.join('\n'), [finding({ line: 600, lines: [600] })]);
    expect(context).toContain('L100 export function parse() {');
    expect(context).toContain('600|   const v599 = 599;');
    expect(context).not.toContain('300|');
    expect(context).not.toContain('900|');
  });
});

describe('fallbackPlan and planToMarkdown', () => {
  it('builds steps from the scanner and renders Markdown with checks', () => {
    const plan = fallbackPlan('src/a.ts', [finding({ lines: [20, 24] })], ['src/b.ts']);
    expect(plan.steps[0]).toMatchObject({ title: 'Nesting depth 6', detail: 'Extract a helper', lines: [20, 24] });
    const md = planToMarkdown('src/a.ts', plan, 'static-fallback');
    expect(md).toContain('# Refactor plan: src/a.ts');
    expect(md).toContain('1. **Nesting depth 6** (lines 20–24)');
    expect(md).toContain('   Check: The Necro-Docs rescan');
    expect(md).toContain('src/b.ts');
  });

  it('does not turn repeats far apart into one wide range', () => {
    const [step] = fallbackPlan('src/a.ts', [finding({ kind: 'ignored-catch', line: 236, lines: [236, 1277, 1510] })], []).steps;
    expect(step.lines).toEqual([236, 236]);
    expect(step.detail).toContain('Also at lines 1277, 1510');
  });
});
