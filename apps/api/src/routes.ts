import type { Hono } from 'hono';
import { registerAuthRoutes } from './routes-auth';
import { registerStatsRoutes } from './routes-stats';
import { registerTimerRoutes } from './routes-timer';
import { jstDay } from '@study-timer/core';
import type { AppEnv } from './env';
import { ApiError } from './errors';

type App = Hono<AppEnv>;

/**
 * エンドポイント一覧(docs/design/API設計.md 2. と対応)。
 * 実装済みのものは registerRoutes() の中で個別に登録し、ここでは未実装の枠だけを登録する。
 * 実装するときは、該当の行を削除して、下の「実装済み」に移す。
 */
const STUBS: ReadonlyArray<readonly [method: string, path: string, req: string]> = [
  // 同期
  ['POST', '/sync', 'REQ-017'],
  // 分析(Could。Q09 が未決)
  ['POST', '/analysis', 'REQ-020'],
];

export function registerRoutes(app: App): void {
  // ---- 実装済み ----
  // 疎通確認。DBには触れない
  app.get('/health', (c) => {
    const now = Date.now();
    return c.json({ ok: true, serverAt: now, today: jstDay(now) });
  });

  // 認証・ユーザー・アイコン
  registerAuthRoutes(app);
  // カテゴリ・タスク・計測
  registerTimerRoutes(app);
  // 集計・みんな・書き出し
  registerStatsRoutes(app);

  // ---- 未実装(501を返す枠) ----
  for (const [method, path, req] of STUBS) {
    app.on(method, path, () => {
      throw new ApiError(501, 'NOT_IMPLEMENTED', '未実装です', { requirement: req });
    });
  }
}
