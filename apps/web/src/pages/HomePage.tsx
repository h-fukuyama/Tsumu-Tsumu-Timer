import { formatHMS } from '@study-timer/core';
import { useLocalSession } from '../lib/useLocalSession';

/**
 * 計測ホーム(S01)と計測中(S04)の試作。
 * いまは端末内だけで動き、カテゴリ・詳細の保存、再開、タスクの完了/保留、同期は未実装。
 * 計測の中核ロジックは packages/core にあり、ここはその画面側の確認用。
 */
export function HomePage() {
  const { session, seconds, pauses, finished, start, pause, resume, end } = useLocalSession();

  if (!session) {
    return (
      <section className="page">
        <h1>計測</h1>
        {finished && (
          <div className="card" role="status">
            <strong>セッションを終了しました</strong>
            <p>
              計測時間 {formatHMS(finished.seconds)} / 中断 {finished.pauses}回
            </p>
          </div>
        )}
        <div className="stack">
          <button className="btn primary" onClick={start}>
            ＋ 新規
          </button>
          <button className="btn" disabled title="未実装(S03)">
            ▶ 再開
          </button>
        </div>
        <p className="muted">
          試作です。カテゴリ・詳細の入力、タスクの保存、サーバーとの同期はこれから実装します。
        </p>
      </section>
    );
  }

  const paused = session.state === 'paused';
  return (
    <section className="page timer-page">
      <p className={paused ? 'badge paused' : 'badge running'}>{paused ? '⏸ 中断中' : '● 計測中'}</p>
      <div className="timer" aria-live="off">
        {formatHMS(seconds)}
      </div>
      <p className="muted">中断 {pauses}回</p>
      <div className="stack">
        {paused ? (
          <button className="btn primary" onClick={resume}>
            ▶ 再開
          </button>
        ) : (
          <button className="btn" onClick={pause}>
            ⏸ 中断
          </button>
        )}
        <button className="btn danger" onClick={end}>
          セッションの終了
        </button>
      </div>
    </section>
  );
}
