// APIのテスト用の部品: 本物のコード(src/)を esbuild でまとめて読み込み、
// D1 の代わりに node:sqlite(メモリ上のSQLite)をつなぐ。追加のインストールは不要。
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);

let bundled;
export async function loadApp() {
  if (!bundled) {
    const out = await build({
      entryPoints: [fileURLToPath(new URL('test/entry.ts', root))],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      conditions: ['workerd', 'worker', 'import'],
      logLevel: 'silent',
    });
    const code = out.outputFiles[0].text;
    bundled = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  }
  return bundled;
}

/** D1Database の、使っている範囲だけの代用 */
function d1(db) {
  const make = (sql, args = []) => ({
    bind: (...a) => make(sql, a),
    first: async (col) => {
      const row = db.prepare(sql).get(...args);
      if (row === undefined) return null;
      return col ? row[col] : { ...row };
    },
    all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (sql) => make(sql),
    // D1 の batch は、1つのトランザクション(途中で失敗したら、すべて取り消す)
    batch: async (stmts) => {
      const out = [];
      db.exec('BEGIN');
      try {
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return out;
    },
  };
}

export function newEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const dir = new URL('migrations/', root);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(f, dir), 'utf8'));
  }
  return { raw: db, env: { DB: d1(db), PIN_PEPPER: 'test-pepper' } };
}

/** アプリを呼ぶ小さなクライアント。ip を変えてレート制限を分けられる */
export function client(app, env, { ip = '203.0.113.1' } = {}) {
  const call = async (method, path, { json, token, headers } = {}) => {
    const h = { 'CF-Connecting-IP': ip, ...(headers ?? {}) };
    if (token) h.Authorization = `Bearer ${token}`;
    let body;
    if (json !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await app.request(`/api/v1${path}`, { method, headers: h, body }, env);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  };
  return {
    get: (p, o) => call('GET', p, o),
    post: (p, o) => call('POST', p, o),
    put: (p, o) => call('PUT', p, o),
    patch: (p, o) => call('PATCH', p, o),
    del: (p, o) => call('DELETE', p, o),
  };
}
