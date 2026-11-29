import { NextRequest, NextResponse } from 'next/server';
import { createPullRequest, PrError } from '@/lib/githubPr';
import { getInstallationToken, INSTALLATIONS_COOKIE, openInstallations } from '@/lib/auth/github-app';
import { parseGitHubUrl } from '@/lib/repoAnalyzer';

/**
 * POST /api/pr
 * Body: { repositoryUrl, filePath, originalCode, patchedCode, summary, rotScore? }
 * Uses the connected GitHub App installation first, then an optional PAT or GITHUB_TOKEN as fallback.
 * Creates a new branch, commits the patched file and opens a pull request. The default branch is never modified.
 */
const fail = (code: string, message: string, status: number) => NextResponse.json({ success: false, error: { code, message } }, { status });
const fallbackErrors = new Set<PrError['code']>(['INVALID_TOKEN', 'NO_PUSH_ACCESS']);

export async function POST(request: NextRequest) {
  const startedAt = performance.now();
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return fail('INVALID_REQUEST', 'Request body must be valid JSON.', 400); }

  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  const repositoryUrl = str(body.repositoryUrl);
  const supplied = request.headers.get('x-github-token')?.trim() ?? '';
  const fallbackToken = supplied || process.env.GITHUB_TOKEN?.trim() || '';
  let installationToken = '';
  try {
    const { owner } = parseGitHubUrl(repositoryUrl);
    const installation = openInstallations(request.cookies.get(INSTALLATIONS_COOKIE)?.value)
      .find((item) => item.account.toLowerCase() === owner.toLowerCase());
    if (installation) installationToken = (await getInstallationToken(installation.id)).token;
  } catch {
    // Fall back to the explicit PAT/server token when App credentials are unavailable.
  }

  // Installation tokens are ~380 chars, so the 255 limit applies only to PATs.
  const usable = (token: string, max: number) => token.length <= max && !/\s/.test(token);
  const tokens = [...new Set([usable(installationToken, 1000) && installationToken, usable(fallbackToken, 255) && fallbackToken].filter(Boolean) as string[])];
  if (tokens.length === 0) {
    return supplied || installationToken
      ? fail('INVALID_TOKEN', 'The GitHub token is malformed.', 401)
      : fail('MISSING_TOKEN', 'No GitHub App installation or token is configured to open the PR.', 401);
  }

  try {
    let lastError: PrError | undefined;
    for (const token of tokens) {
      try {
        const result = await createPullRequest({
          repositoryUrl,
          filePath: str(body.filePath),
          originalCode: str(body.originalCode),
          patchedCode: str(body.patchedCode),
          summary: str(body.summary),
          rotScore: typeof body.rotScore === 'number' && Number.isFinite(body.rotScore) ? body.rotScore : undefined,
          token,
        });
        return NextResponse.json({ success: true, data: result, meta: { timestamp: Date.now(), duration: Math.round(performance.now() - startedAt) } });
      } catch (error) {
        if (!(error instanceof PrError)) throw error;
        lastError = error;
        if (!fallbackErrors.has(error.code)) throw error;
      }
    }
    if (lastError) throw lastError;
    return fail('GITHUB_ERROR', 'Could not create the pull request.', 502);
  } catch (error) {
    if (error instanceof PrError) return fail(error.code, error.message, error.status);
    console.warn('[pr] unexpected failure:', error instanceof Error ? error.name : 'unknown');
    return fail('GITHUB_ERROR', 'Could not reach GitHub.', 502);
  }
}
