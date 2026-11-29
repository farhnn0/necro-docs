import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

// Nesting depth 6 inside `parse`: a structural finding, nothing a local edit can fix.
const CODE = [
  "import { emit } from './bus';",
  '',
  'export function parse(chunks: string[]) {',
  '  for (const chunk of chunks) {',
  '    if (chunk) {',
  "      for (const line of chunk.split('\\n')) {",
  "        if (line.startsWith('data:')) {",
  "          if (line !== 'data: [DONE]') {",
  '            if (line.length > 6) {',
  '              emit(line.slice(6));',
  '            }',
  '          }',
  '        }',
  '      }',
  '    }',
  '  }',
  '}',
  '',
].join('\n');

/** Stubs the OpenAI-compatible provider with one reply per call and records the prompts. */
function stubModel(...replies: unknown[]) {
  const prompts: string[] = [];
  vi.stubEnv('OPENCODE_BASE_URL', '');
  vi.stubEnv('OPENCODE_CHAT_COMPLETIONS_URL', '');
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
  vi.stubGlobal('fetch', (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    prompts.push(sent.messages[0].content);
    const reply = replies[prompts.length - 1] ?? replies[replies.length - 1];
    return Response.json({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] });
  }) as typeof fetch);
  return prompts;
}

function noProvider() {
  for (const name of ['OPENCODE_BASE_URL', 'OPENCODE_CHAT_COMPLETIONS_URL', 'GEMINI_API_KEY', 'OPENAI_API_KEY']) vi.stubEnv(name, '');
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}

const plan = async (body: unknown) => {
  const response = await POST(new Request('http://localhost/api/refactor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() as Record<string, unknown> & { plan: Record<string, unknown> | null; provider: string; message?: string } };
};

const GROUNDED = {
  summary: 'The SSE loop nests six levels deep; extract line parsing.',
  steps: [
    { title: 'Pin current behaviour', detail: 'Add a test for parse with data, [DONE] and short lines.' },
    { title: 'Extract parseDataLine', detail: 'Move lines 7-11 into parseDataLine(line) returning the payload or null.', lines: [7, 11] },
    { title: 'Bad range', detail: 'This range is outside the file and must be dropped.', lines: [400, 500] },
  ],
  tests: ['parse emits payloads and skips [DONE]'],
  risks: ['src/stream.ts imports parse'],
  acceptance: ['parse keeps its signature'],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/refactor', () => {
  it('returns a grounded AI plan, drops out-of-file ranges, and never returns code', async () => {
    const prompts = stubModel(GROUNDED);
    const { status, data } = await plan({ path: 'src/sse.ts', code: CODE, importedBy: ['src/stream.ts'], dependencies: ['zod'] });
    expect(status).toBe(200);
    expect(data.provider).toBe('ai');
    const steps = data.plan!.steps as Array<{ title: string; lines?: number[] }>;
    expect(steps.map((s) => s.title)).toEqual(['Pin current behaviour', 'Extract parseDataLine', 'Bad range']);
    expect(steps[1].lines).toEqual([7, 11]);
    expect(steps[2]).not.toHaveProperty('lines');
    // The model gets the scanner's structural finding plus repository context.
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('[deep-nesting]');
    expect(prompts[0]).toContain('src/stream.ts');
    expect(prompts[0]).toContain('zod');
    expect(JSON.stringify(data)).not.toContain('emit(line.slice(6))');
  });

  it('retries a plan that never points at a finding, then falls back to the static plan', async () => {
    // No step names any lines, so nothing ties the plan to the finding.
    const ungrounded = { summary: 'Tidy imports.', steps: [{ title: 'Sort imports', detail: 'Sort the imports alphabetically.' }] };
    const prompts = stubModel(ungrounded, 'not json');
    const { data } = await plan({ path: 'src/sse.ts', code: CODE });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/previous answer was rejected: no step's "lines" are near a listed finding/);
    expect(data.provider).toBe('static-fallback');
    expect(data.message).toMatch(/rejected because the reply was not the requested JSON/);
    expect((data.plan!.steps as unknown[]).length).toBeGreaterThan(0);
  });

  it('uses the static plan without a provider and names importing files as a risk', async () => {
    const fetchSpy = noProvider();
    const { data } = await plan({ path: 'src/sse.ts', code: CODE, importedBy: ['src/stream.ts'] });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(data.provider).toBe('static-fallback');
    expect(data.message).toMatch(/No AI provider is configured/);
    expect((data.plan!.risks as string[])[0]).toContain('src/stream.ts');
  });

  it('returns plan: null without calling the provider when nothing is structural', async () => {
    const fetchSpy = noProvider();
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const { data } = await plan({ path: 'src/ok.ts', code: 'export const ok = 1;\n' });
    expect(data.plan).toBeNull();
    expect(data.message).toMatch(/no structural findings/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('validates input', async () => {
    noProvider();
    expect((await plan({ path: 'a.ts' })).status).toBe(400);
    expect((await plan({ path: 'a.ts', code: 'x'.repeat(100_001) })).status).toBe(413);
    const bad = await POST(new Request('http://localhost/api/refactor', { method: 'POST', body: '{' }));
    expect(bad.status).toBe(400);
  });
});
