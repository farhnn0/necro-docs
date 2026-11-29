'use client';

import { useState } from 'react';
import { Check, ClipboardList, Copy, Loader2 } from 'lucide-react';
import { planToMarkdown, type PlanProvider, type RefactorPlan as Plan } from '@/lib/refactorPlan';

type PlanState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; plan: Plan | null; provider: PlanProvider; message?: string };

const buttonClass = 'rounded-lg border border-hairline bg-white px-2.5 py-1 text-[11px] font-medium text-muted hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent';

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2.5">
      <h5 className="font-mono text-[10px] uppercase text-muted">{title}</h5>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] leading-relaxed text-ink">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}

/**
 * Asks POST /api/refactor for a plan for the structural findings Surgical Patch cannot fix.
 * A plan describes a refactor; nothing here applies changes. Render it with `key={path}`.
 */
export function RefactorPlan({ path, code, importedBy = [], dependencies = [] }: {
  path: string;
  code: string;
  importedBy?: string[];
  dependencies?: string[];
}) {
  const [state, setState] = useState<PlanState>({ status: 'idle' });
  const [copied, setCopied] = useState(false);

  const request = async () => {
    setState({ status: 'loading' });
    try {
      const response = await fetch('/api/refactor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, code, importedBy, dependencies }) });
      const data = (await response.json()) as { plan?: Plan | null; provider?: string; message?: string; error?: string };
      if (!response.ok || data.plan === undefined) {
        setState({ status: 'error', message: data.error ?? 'The refactor plan could not be created.' });
        return;
      }
      setState({ status: 'ready', plan: data.plan, provider: data.provider === 'ai' ? 'ai' : 'static-fallback', message: data.message });
    } catch {
      setState({ status: 'error', message: 'The server could not be reached.' });
    }
  };

  const copy = async () => {
    if (state.status !== 'ready' || !state.plan || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(planToMarkdown(path, state.plan, state.provider));
    } catch {
      return; // Clipboard permission denied: the button must not claim "Copied".
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="mt-3 border-t border-hairline pt-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <ClipboardList size={13} className="text-ink shrink-0" aria-hidden="true" />
          <h4 className="font-display text-[12px] font-semibold text-ink truncate">Refactor plan</h4>
          {state.status === 'ready' && state.plan && (
            <span className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[9px] font-bold ${state.provider === 'ai' ? 'bg-stageSky text-skyAccent' : 'bg-surface text-muted border border-hairline'}`}>
              {state.provider === 'ai' ? 'AI PLAN' : 'STATIC PLAN'}
            </span>
          )}
        </div>
        {state.status === 'ready' && state.plan && (
          <button type="button" onClick={() => void copy()} className={`flex items-center gap-1 ${buttonClass}`}>
            {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
            <span>{copied ? 'Copied' : 'Copy plan'}</span>
          </button>
        )}
      </div>

      {state.status === 'idle' && (
        <>
          <p className="mt-1 text-[11px] leading-normal text-muted">Get step-by-step guidance for the structural findings, grounded on this file and the files that import it. Nothing is changed.</p>
          <button type="button" onClick={() => void request()} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-ink bg-white px-3 py-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">
            <ClipboardList size={12} aria-hidden="true" />
            <span>Plan refactor</span>
          </button>
        </>
      )}
      {state.status === 'loading' && (
        <p role="status" className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
          <Loader2 size={12} className="animate-spin" aria-hidden="true" /> Planning the refactor…
        </p>
      )}
      {state.status === 'error' && (
        <div role="alert" className="mt-2 text-[12px]">
          <p className="text-crimson">{state.message}</p>
          <button type="button" onClick={() => void request()} className={`mt-2 ${buttonClass}`}>Try again</button>
        </div>
      )}
      {state.status === 'ready' && (
        <div aria-live="polite">
          {state.message && <p className="mt-1.5 text-[11px] leading-normal text-muted">{state.message}</p>}
          {state.plan && (
            <>
              <p className="mt-2 text-[12px] leading-relaxed text-ink">{state.plan.summary}</p>
              <ol className="mt-2.5 space-y-2">
                {state.plan.steps.map((step, i) => (
                  <li key={`${i}-${step.title}`} className="rounded-lg border border-hairline bg-white px-2.5 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12px] font-semibold text-ink">{i + 1}. {step.title}</span>
                      {step.lines && <span className="shrink-0 font-mono text-[10px] text-muted">L{step.lines[0]}–{step.lines[1]}</span>}
                    </div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{step.detail}</p>
                    {step.verify && (
                      <p className="mt-1 flex gap-1 text-[11px] leading-snug text-emerald">
                        <Check size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span><span className="sr-only">Check: </span>{step.verify}</span>
                      </p>
                    )}
                  </li>
                ))}
              </ol>
              <List title="Tests" items={state.plan.tests} />
              <List title="Risks" items={state.plan.risks} />
              <List title="Done when" items={state.plan.acceptance} />
              <p className="mt-2.5 text-[10px] leading-normal text-muted">A plan only: review it, then refactor one step at a time and rescan.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
