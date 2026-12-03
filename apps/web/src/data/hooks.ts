import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { useRepo } from './RepoProvider';
import type { Repository } from './repository';
import type { UserProfile } from './types';

export { useRepo } from './RepoProvider';

export interface QueryState<T> {
  /** 取得済みの値。読み直している間も、直前の値を保つ(画面がちらつかない) */
  data: T | undefined;
  /** 直近の取得が失敗したときの例外(RepoError など)。成功すると undefined に戻る */
  error: unknown;
  /** 最初の取得が終わるまで true */
  loading: boolean;
  /** 読み直す */
  reload: () => void;
}

export interface QueryOptions {
  /** この間隔(ミリ秒)ごとに読み直す(計測中の合計時間など) */
  refreshMs?: number;
  /** false の間は取得しない */
  enabled?: boolean;
}

/**
 * Repository から読み取る。変更があると(subscribe)、自動で読み直す。
 * 例: const { data: tasks } = useRepoQuery((r) => r.listTasks({ status: 'hold' }), []);
 * deps には、取得の条件(ID や期間など)を入れる。
 */
export function useRepoQuery<T>(fetcher: (repo: Repository) => Promise<T>, deps: DependencyList = [], options: QueryOptions = {}): QueryState<T> {
  const repo = useRepo();
  const enabled = options.enabled ?? true;
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({
    data: undefined,
    error: undefined,
    loading: enabled,
  });
  const seq = useRef(0);
  const mounted = useRef(true);

  const run = useCallback(() => {
    const id = ++seq.current;
    fetcherRef.current(repo).then(
      (data) => {
        if (mounted.current && id === seq.current) setState({ data, error: undefined, loading: false });
      },
      (error: unknown) => {
        if (mounted.current && id === seq.current) setState((s) => ({ data: s.data, error, loading: false }));
      },
    );
  }, [repo]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    run();
    return repo.subscribe(run);
    // 取得の条件(deps)は呼び出し側が決める
  }, [repo, enabled, run, ...deps]);

  useEffect(() => {
    if (!enabled || !options.refreshMs) return;
    const t = setInterval(run, options.refreshMs);
    return () => clearInterval(t);
  }, [enabled, options.refreshMs, run]);

  return { data: state.data, error: state.error, loading: state.loading, reload: run };
}

export interface AuthState {
  /** ログイン中の利用者。未ログインは null。確認中は undefined */
  user: UserProfile | null | undefined;
  /** 確認中(最初の取得が終わるまで) */
  loading: boolean;
}

/** ログイン状態。ログイン・ログアウト・ニックネーム変更・PIN変更で、自動で更新される */
export function useAuth(): AuthState {
  const { data, loading } = useRepoQuery((r) => r.currentUser(), []);
  return { user: loading ? undefined : (data ?? null), loading };
}

/**
 * 現在時刻(Repository の now())。intervalMs ごとと、画面に戻ったときに更新する。
 * 計測の経過時間は、これと core の elapsedSec(session, now) で、毎回計算し直す(カウントアップしない)。
 */
export function useNow(intervalMs = 250): number {
  const repo = useRepo();
  const [now, setNow] = useState(() => repo.now());
  useEffect(() => {
    const tick = () => setNow(repo.now());
    tick();
    const t = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [repo, intervalMs]);
  return now;
}
