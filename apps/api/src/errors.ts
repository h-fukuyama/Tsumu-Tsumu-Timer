import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** API設計.md 1. 共通仕様 のエラーコード */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_TIME'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'FORBIDDEN'
  | 'PIN_CHANGE_REQUIRED'
  | 'NOT_FOUND'
  | 'NICKNAME_TAKEN'
  | 'DUPLICATE_TITLE'
  | 'SESSION_ALREADY_RUNNING'
  | 'INVALID_STATE'
  | 'TASK_COMPLETED'
  | 'TRIM_EXCEEDS_MEASURED'
  | 'RATE_LIMITED'
  | 'LOGIN_LOCKED'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL';

export class ApiError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: ErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
