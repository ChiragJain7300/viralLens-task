export class ProviderError extends Error {
  constructor(
    public readonly status: number,
    public readonly userMessage: string,
    detail: string,
  ) {
    super(detail);
    this.name = "ProviderError";
  }
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function mapUpstreamStatus(
  provider: string,
  upstreamStatus: number,
  body: string,
): ProviderError {
  const detail = `${provider} error (${upstreamStatus}): ${body.slice(0, 200)}`;
  if (upstreamStatus === 429) {
    return new ProviderError(
      429,
      "The AI provider rate limit or quota was reached. Please wait a moment and try again.",
      detail,
    );
  }
  if (upstreamStatus === 401 || upstreamStatus === 403) {
    return new ProviderError(
      502,
      "AI provider authentication failed. Check the configured API key.",
      detail,
    );
  }
  if (upstreamStatus === 400 || upstreamStatus === 404) {
    return new ProviderError(
      502,
      "AI provider rejected the request. Check the configured model name.",
      detail,
    );
  }
  return new ProviderError(
    503,
    "The AI model is temporarily busy or unavailable. Please try again in a few seconds.",
    detail,
  );
}

/**
 * Posts JSON to an external AI provider with a request timeout and brief exponential
 * backoff on transient busy/rate-limit responses (429, 5xx, network errors).
 */
export async function postProviderJson<T>(
  provider: string,
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  retryDelaysMs: number[] = [700, 1500],
): Promise<T> {
  let lastError: ProviderError | null = null;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });

      if (res.ok) {
        return (await res.json()) as T;
      }

      const body = await res.text().catch(() => "");
      const mapped = mapUpstreamStatus(provider, res.status, body);
      if (!RETRYABLE_STATUSES.has(res.status) || attempt === retryDelaysMs.length) {
        throw mapped;
      }
      lastError = mapped;
    } catch (err) {
      if (err instanceof ProviderError) {
        if (attempt === retryDelaysMs.length) throw err;
        lastError = err;
      } else {
        const msg = err instanceof Error ? err.message : "Network error";
        const mapped = new ProviderError(
          503,
          "The AI model is temporarily busy or unreachable. Please try again in a few seconds.",
          `${provider} network error: ${msg}`,
        );
        if (attempt === retryDelaysMs.length) throw mapped;
        lastError = mapped;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
  }

  throw (
    lastError ??
    new ProviderError(
      503,
      "The AI model is temporarily busy or unavailable. Please try again in a few seconds.",
      `${provider} request failed`,
    )
  );
}
