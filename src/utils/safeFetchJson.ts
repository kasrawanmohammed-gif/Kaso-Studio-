export interface SafeJsonResult<T> {
  ok: boolean;
  status: number;
  isJson: boolean;
  data?: T;
  error?: string;
}

/**
 * Safely parses HTTP responses without throwing SyntaxError when static hosts
 * or SPA fallbacks return HTML/plain text (e.g. Vercel 404 or index.html).
 */
export async function safeFetchJson<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<SafeJsonResult<T>> {
  const response = await fetch(url, init);
  const contentType = response.headers.get('content-type') ?? '';
  const isJsonHeader =
    contentType.includes('application/json') || contentType.includes('+json');

  if (!isJsonHeader) {
    return {
      ok: false,
      status: response.status,
      isJson: false,
      error: `Backend endpoint unavailable (${response.status || 'non-JSON response'}).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return {
      ok: false,
      status: response.status,
      isJson: false,
      error: `Received malformed JSON from server (${response.status}).`,
    };
  }

  if (!response.ok) {
    const errMessage =
      typeof parsed === 'object' &&
      parsed !== null &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed with status ${response.status}.`;
    return {
      ok: false,
      status: response.status,
      isJson: true,
      data: parsed as T,
      error: errMessage,
    };
  }

  return {
    ok: true,
    status: response.status,
    isJson: true,
    data: parsed as T,
  };
}
