import { ApiError } from './errors';

/** 400 VALIDATION_ERROR */
export function bad(message: string, details: Record<string, unknown> = {}): ApiError {
  return new ApiError(400, 'VALIDATION_ERROR', message, details);
}

/** リクエストの本文(JSONのオブジェクト)を読む */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('入力が正しくありません');
  return body as Record<string, unknown>;
}

/** クライアントが作るID(UUID など)。英数字・- ・_ の80文字まで */
export function checkId(raw: unknown, field: string): string {
  if (typeof raw !== 'string' || !/^[\w-]{1,80}$/.test(raw)) throw bad('IDが正しくありません', { field });
  return raw;
}
