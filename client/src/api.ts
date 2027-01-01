export class ApiError extends Error {
  status: number;
  code?: string;
  maxTokens?: number;
  constructor(
    message: string,
    status: number,
    extra?: { code?: string; maxTokens?: number }
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.maxTokens = extra?.maxTokens;
  }
}

export async function apiFetch<T>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
  }
): Promise<T> {
  const res = await fetch(path, {
    method: options?.method ?? 'GET',
    credentials: 'include',
    headers: options?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const rec =
      data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    const errMsg =
      rec && typeof rec.error === 'string'
        ? rec.error
        : `Request failed (HTTP ${res.status})`;
    const code = rec && typeof rec.code === 'string' ? rec.code : undefined;
    const maxTokens =
      rec && typeof rec.maxTokens === 'number' ? rec.maxTokens : undefined;
    throw new ApiError(errMsg, res.status, { code, maxTokens });
  }

  return data as T;
}
