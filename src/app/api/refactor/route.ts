import { NextResponse } from 'next/server';
import { configuredProvider } from '@/lib/aiProvider';
import { scanSource } from '@/lib/repoAnalyzer';
import { fallbackPlan, parsePlan, planPrompt, privateDeclarations, structuralTargets, type PlanProvider, type RefactorPlan } from '@/lib/refactorPlan';

/**
 * POST /api/refactor
 * Body: { path: string, code: string, dependencies?: string[], importedBy?: string[] }
 * Returns { plan, provider, message? }.
 *
 * Plans the structural findings (size, nesting, duplication, branching, coupling, debt) that /api/patch does not touch.
 * The file is scanned here; client findings are not accepted. A model reply is used only when it is valid JSON and at
 * least one step points at lines near a finding; otherwise a static plan built from the scanner's suggestions is returned.
 * The response never contains code: a plan describes a refactor and applies nothing.
 */

interface RefactorResponse {
  plan: RefactorPlan | null;
  provider: PlanProvider;
  message?: string;
}

const MAX_CODE_CHARS = 100_000;
const AI_TIMEOUT_MS = 60_000;

const strings = (value: unknown, max: number): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length <= 200).slice(0, max) : [];

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }
  if (body === null || typeof body !== 'object') return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  const path = typeof body.path === 'string' ? body.path.slice(0, 500) : '';
  const code = typeof body.code === 'string' ? body.code : '';
  if (!path || !code) return NextResponse.json({ error: 'path and code are required.' }, { status: 400 });
  if (code.length > MAX_CODE_CHARS) return NextResponse.json({ error: `File is too large to plan (over ${MAX_CODE_CHARS} characters).` }, { status: 413 });

  const targets = structuralTargets(scanSource(path, code));
  if (targets.length === 0) {
    return NextResponse.json<RefactorResponse>({ plan: null, provider: 'static-fallback', message: 'The scanner found no structural findings to plan a refactor for.' });
  }
  const dependencies = strings(body.dependencies, 200);
  const importedBy = strings(body.importedBy, 20);
  const fallback = (message: string) =>
    NextResponse.json<RefactorResponse>({ plan: fallbackPlan(path, targets, importedBy), provider: 'static-fallback', message });

  const ask = configuredProvider();
  if (!ask) return fallback('No AI provider is configured, so this plan comes from the scanner suggestions.');

  const lineCount = code.split(/\r?\n/).length;
  const privateNames = privateDeclarations(code);
  let feedback: string | null = null;
  try {
    // One retry: the model sees why its first plan was rejected.
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await ask(planPrompt(path, code, targets, dependencies, importedBy, feedback), AbortSignal.timeout(AI_TIMEOUT_MS));
      // The last attempt keeps the clean steps and drops the rest, rather than discarding a mostly good plan.
      const result = reply ? parsePlan(reply, lineCount, targets, attempt === 1, privateNames) : { reason: 'the provider returned no reply.' };
      if ('plan' in result) {
        const message = result.dropped.length
          ? `${result.dropped.length} step${result.dropped.length === 1 ? ' was' : 's were'} removed because ${result.dropped.join(' ')}`
          : undefined;
        return NextResponse.json<RefactorResponse>({ plan: result.plan, provider: 'ai', ...(message ? { message } : {}) });
      }
      feedback = result.reason;
    }
  } catch (error) {
    console.warn(`[refactor] AI request failed for ${path}: ${error instanceof Error ? error.name : 'unknown'}`);
    return fallback('The AI provider did not answer, so this plan comes from the scanner suggestions.');
  }
  return fallback(`The AI plan was rejected because ${feedback} This plan comes from the scanner suggestions.`);
}
