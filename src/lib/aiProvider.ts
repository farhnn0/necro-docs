/**
 * AI provider used to synthesize patches and refactor plans: an OpenCode-compatible endpoint, then Gemini, then OpenAI.
 * Moved unchanged from src/app/api/patch/route.ts so both routes share one implementation.
 */
export type Ask = (prompt: string, signal: AbortSignal) => Promise<string | null>;

export function chatProvider(url: string, model: string, key: string | undefined): Ask {
  return async (prompt, signal) => {
    const response = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model, temperature: 0.1, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content ?? null;
  };
}

export function geminiProvider(key: string, model: string): Ask {
  return async (prompt, signal) => {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          // Edits are short, so the model keeps its default thinking budget: reasoning is what makes a patch correct.
          maxOutputTokens: 32_768,
        },
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> };
    const text = (data.candidates?.[0]?.content?.parts ?? []).filter((part) => !part.thought && part.text).map((part) => part.text).join('');
    return text || null;
  };
}

/**
 * First configured provider: OpenCode-compatible endpoint, then Gemini, then OpenAI.
 * PATCH_MODEL overrides that provider's model, because editing code needs a stronger model than summarizing it.
 */
export function configuredProvider(): Ask | null {
  const env = (name: string) => process.env[name]?.trim() || undefined;
  const patchModel = env('PATCH_MODEL');
  const opencodeModel = patchModel ?? env('OPENCODE_MODEL');
  const opencodeBase = env('OPENCODE_BASE_URL');
  const opencodeUrl = env('OPENCODE_CHAT_COMPLETIONS_URL') ?? (opencodeBase ? `${opencodeBase.replace(/\/+$/, '')}/chat/completions` : undefined);
  if (opencodeUrl && opencodeModel) return chatProvider(opencodeUrl, opencodeModel, env('OPENCODE_API_KEY'));
  const geminiKey = env('GEMINI_API_KEY');
  if (geminiKey) return geminiProvider(geminiKey, patchModel ?? env('GEMINI_MODEL') ?? 'gemini-2.5-flash');
  const openAiKey = env('OPENAI_API_KEY');
  if (openAiKey) return chatProvider('https://api.openai.com/v1/chat/completions', patchModel ?? env('OPENAI_MODEL') ?? 'gpt-4o-mini', openAiKey);
  return null;
}

