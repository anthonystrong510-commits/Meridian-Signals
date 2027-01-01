export async function safeReadJson<T extends Record<string, unknown>>(
  res: Response
): Promise<{ data: T | null; rawText: string; isJson: boolean }> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  if (!rawText) {
    return { data: null, rawText: '', isJson: false };
  }
  if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
    try {
      return { data: JSON.parse(rawText) as T, rawText, isJson: true };
    } catch {
      return { data: null, rawText, isJson: false };
    }
  }
  return { data: null, rawText, isJson: false };
}

export function extractApiError(
  res: Response,
  data: Record<string, unknown> | null,
  rawText: string,
  fallback: string
): string {
  if (data && typeof data.error === 'string' && data.error.trim().length > 0) {
    return data.error;
  }
  if (res.status === 404) {
    return 'API route not found (404). Ensure Vercel serverless function deployment and vercel.json rewrites are active.';
  }
  const trimmed = rawText.trim();
  if (trimmed.length > 0 && trimmed.length < 180 && !trimmed.startsWith('<')) {
    return trimmed;
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  retries = 1
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(input, init);
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}
