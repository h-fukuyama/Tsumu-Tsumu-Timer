import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createApiRepository } from './apiRepository';
import { createLocalRepository } from './localRepository';
import type { Repository } from './repository';
import type { SeedOptions } from './seed';

/**
 * 画面に Repository を渡す。画面は useRepo() で受け取る(hooks.ts)。
 * 既定は、端末内のモック(localRepository)。API結合のときは、ここの既定を差し替える(画面は変えない)。
 *
 * URL パラメータ(テスト・確認用。開発用とE2E用のビルドだけで有効。本番のビルドでは無視される。読み込み時に取り除く):
 *   ?reset=1             保存済みのデータを捨てて、サンプルから始める
 *   ?reset=1&login=1     サンプルから始めて、たろうでログインした状態にする
 *   ?reset=1&temppin=1   たろうを、仮のPINでログインした状態にする(強制のPIN変更を確かめる)
 */

const RepoContext = createContext<Repository | null>(null);

const RESET_PARAMS = ['reset', 'login', 'temppin'];

/** テスト用のURLパラメータを読んでよいか(開発用ビルドと、E2E用ビルドだけ。本番のビルドでは false) */
const TEST_HOOKS = import.meta.env.DEV || import.meta.env.MODE === 'e2e';

let defaultRepo: Repository | null = null;

/** 既定の Repository(1つだけ作る)。URL の ?reset=1 などを読んで、読み込み後にURLから取り除く */
export function getDefaultRepository(): Repository {
  if (defaultRepo) return defaultRepo;
  // VITE_REPO=api のビルド・開発サーバーでは、APIにつなぐ(それ以外は、端末内のモック)
  if (import.meta.env.VITE_REPO === 'api') return (defaultRepo = createApiRepository());
  let reset = false;
  const seed: SeedOptions = {};
  // テスト用のURLは、開発用(npm run dev)とE2E用ビルド(--mode e2e)だけで有効にする。
  // 本番のビルドでは読まない(リンクを開くだけで、記録が消えたり、PINなしでログインされたりしないように)。
  if (TEST_HOOKS && typeof window !== 'undefined') {
    try {
      const url = new URL(window.location.href);
      const q = url.searchParams;
      reset = q.get('reset') === '1';
      seed.login = q.get('login') === '1';
      seed.tempPin = q.get('temppin') === '1';
      if (RESET_PARAMS.some((k) => q.has(k))) {
        // login / temppin だけでも、初期化の指定とみなす
        if (seed.login || seed.tempPin) reset = true;
        RESET_PARAMS.forEach((k) => q.delete(k));
        window.history.replaceState(window.history.state, '', url.pathname + (q.toString() ? `?${q}` : '') + url.hash);
      }
    } catch {
      // URL を読めなくても、そのまま始める
    }
  }
  defaultRepo = createLocalRepository({ reset, seed });
  return defaultRepo;
}

export function RepoProvider({ repo, children }: { repo?: Repository; children: ReactNode }) {
  const value = useMemo(() => repo ?? getDefaultRepository(), [repo]);
  return <RepoContext.Provider value={value}>{children}</RepoContext.Provider>;
}

export function useRepo(): Repository {
  const repo = useContext(RepoContext);
  if (!repo) throw new Error('useRepo は RepoProvider の中で使ってください');
  return repo;
}
