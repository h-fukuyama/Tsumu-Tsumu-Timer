import { recordServerTime } from './clock';

const TOKEN_KEY = 'study-timer/token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // 保存できない環境では、ログイン状態を保持できない
  }
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * APIの呼び出し(docs/design/API設計.md)。
 * - ログイン済みなら Authorization ヘッダーを付ける
 * - 応答の X-Server-Time から、端末とサーバーの時計の差を記録する
 * - エラー応答は ApiRequestError にする
 */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }

  const res = await fetch(`/api/v1${path}`, { ...init, headers, body });

  const serverTime = Number(res.headers.get('X-Server-Time'));
  if (Number.isFinite(serverTime) && serverTime > 0) recordServerTime(serverTime);

  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
    throw new ApiRequestError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? '通信に失敗しました', err?.details);
  }
  return data as T;
}
