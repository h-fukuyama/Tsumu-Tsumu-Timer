import type { Hono } from 'hono';
import { jstDay } from '@study-timer/core';
import type { Bindings } from './env';
import { ApiError } from './errors';

type App = Hono<{ Bindings: Bindings }>;

/**
 * エンドポイント一覧(docs/design/API設計.md 2. と対応)。
 * 実装済みのものは registerRoutes() の中で個別に登録し、ここでは未実装の枠だけを登録する。
 * 実装するときは、該当の行を削除して、下の「実装済み」に移す。
 */
const STUBS: ReadonlyArray<readonly [method: string, path: string, req: string]> = [
  // 認証
  ['POST', '/auth/register', 'REQ-011, 022'],
  ['POST', '/auth/login', 'REQ-011'],
  ['POST', '/auth/logout', 'REQ-011'],
  // ユーザー
  ['GET', '/me', 'REQ-011'],
  ['PATCH', '/me', 'REQ-011, 013'],
  ['PUT', '/me/icon', 'REQ-022'],
  ['PUT', '/me/pin', 'REQ-023'],
  ['DELETE', '/me', 'REQ-015'],
  // カテゴリ
  ['GET', '/categories', 'REQ-001'],
  ['POST', '/categories', 'REQ-001'],
  ['PATCH', '/categories/:id', 'REQ-001'],
  ['DELETE', '/categories/:id', 'REQ-008'],
  // タスク
  ['GET', '/tasks', 'REQ-002, 009'],
  ['GET', '/tasks/:id', 'REQ-009'],
  ['PATCH', '/tasks/:id', 'REQ-009'],
  ['DELETE', '/tasks/:id', 'REQ-008'],
  // 計測
  ['GET', '/sessions/active', 'REQ-003, 004'],
  ['POST', '/sessions/start', 'REQ-001, 002'],
  ['POST', '/sessions/:id/pause', 'REQ-004'],
  ['POST', '/sessions/:id/resume', 'REQ-005'],
  ['POST', '/sessions/:id/end', 'REQ-006, 021'],
  ['PUT', '/sessions/:id/memo', 'REQ-007'],
  ['POST', '/sessions/:id/trim', 'REQ-008'],
  ['DELETE', '/sessions/:id', 'REQ-008'],
  // 同期
  ['POST', '/sync', 'REQ-017'],
  // 集計・分析
  ['GET', '/stats/summary', 'REQ-009'],
  ['GET', '/stats/trend', 'REQ-010'],
  ['GET', '/stats/insights', 'REQ-019'],
  ['POST', '/analysis', 'REQ-020'],
  // 他ユーザー
  ['GET', '/users', 'REQ-012'],
  ['GET', '/users/:nickname/summary', 'REQ-012'],
  ['GET', '/users/:nickname/tasks', 'REQ-012'],
  ['GET', '/users/:nickname/icon', 'REQ-022'],
  // 書き出し
  ['GET', '/export', 'REQ-014'],
];

export function registerRoutes(app: App): void {
  // ---- 実装済み ----
  // 疎通確認。DBには触れない
  app.get('/health', (c) => {
    const now = Date.now();
    return c.json({ ok: true, serverAt: now, today: jstDay(now) });
  });

  // ---- 未実装(501を返す枠) ----
  for (const [method, path, req] of STUBS) {
    app.on(method, path, () => {
      throw new ApiError(501, 'NOT_IMPLEMENTED', '未実装です', { requirement: req });
    });
  }
}
