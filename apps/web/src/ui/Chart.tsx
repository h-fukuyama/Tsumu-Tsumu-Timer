import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { IconNext, IconPrev } from './icons';
import { Duration } from './Duration';
import { formatAxisMin, formatHM } from './format';

export interface PeriodNavProps {
  /** 太字のラベル(「今週」「先週」「今日」など。なければ省く) */
  label?: string;
  /** 期間(「11/30〜12/6」「12/6(日)」。数字は等幅) */
  range: string;
  onPrev: () => void;
  onNext: () => void;
  /** 矢印の読み上げ(「前の週」「次の週」など) */
  prevLabel: string;
  nextLabel: string;
  /** いま(offset 0)のとき、次へは進めない */
  nextDisabled?: boolean;
}

/** 期間の移動(◀ 今週 11/30〜12/6 ▶)。矢印は44px。 */
export function PeriodNav({ label, range, onPrev, onNext, prevLabel, nextLabel, nextDisabled }: PeriodNavProps) {
  return (
    <div className="ui-period">
      <button type="button" className="ui-period__arrow" aria-label={prevLabel} onClick={onPrev}>
        <IconPrev />
      </button>
      <div className="ui-period__label" aria-live="polite">
        {label ? <span>{label}</span> : null}
        <span className="num" style={label ? undefined : { marginLeft: 0 }}>
          {range}
        </span>
      </div>
      <button type="button" className="ui-period__arrow" aria-label={nextLabel} disabled={nextDisabled} onClick={onNext}>
        <IconNext />
      </button>
    </div>
  );
}

export interface ChartBar {
  /** 値(分) */
  minutes: number;
  /** 読み上げと、選んだときの見出し(例: 「12/6(日)」「6時台」) */
  text: string;
  /** 横軸の目盛りの文字(空なら出さない。例: 「月」「12/6」「6時」) */
  xLabel?: string;
  /** 今日の棒(--primary で塗る) */
  today?: boolean;
}

export interface BarChartProps {
  /** 見出し(「日別」「時間帯別」「日別(30日間)」「日別(読書)」など) */
  title: string;
  bars: ChartBar[];
  /** day=24本(時間帯)、week=7本、month=30本。棒の太さと間隔が変わる */
  view: 'day' | 'week' | 'month';
  /** 期間や絞り込みが変わったら変える値(選択を最後の記録のある棒に戻し、棒を0から伸ばし直す) */
  resetKey: string;
  className?: string;
}

function niceTop(max: number): number {
  const c = [30, 60, 120, 240, 360, 480, 720];
  for (const v of c) if (max <= v) return v;
  return Math.ceil(max / 120) * 120;
}
function defaultSel(bars: ChartBar[]): number {
  for (let i = bars.length - 1; i >= 0; i--) if ((bars[i]?.minutes ?? 0) > 0) return i;
  return Math.max(0, bars.length - 1);
}

/**
 * 棒グラフ(素のCSS。カードつき)。色は --tint(過去)と --primary(今日)の2色。
 * 棒を押す・なぞる・左右キーで選ぶと、上の読み出しに、その棒の値を出す。
 * y軸は 0 と、中間、上端の3本。上端は 30/60/120/240/360/480/720分 から選ぶ。
 */
export function BarChart({ title, bars, view, resetKey, className }: BarChartProps) {
  const [sel, setSel] = useState({ key: resetKey, i: defaultSel(bars) });
  const i = sel.key === resetKey ? Math.min(sel.i, bars.length - 1) : defaultSel(bars);
  const select = (n: number) => setSel({ key: resetKey, i: n });

  // 期間が変わったら、0 から伸ばし直す
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    setGrown(false);
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setGrown(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, [resetKey]);

  const top = niceTop(Math.max(0, ...bars.map((b) => b.minutes)));
  const plotRef = useRef<HTMLDivElement>(null);
  const colRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pressing = useRef(false);

  const pick = (e: PointerEvent) => {
    const el = plotRef.current;
    if (!el || !bars.length) return;
    const r = el.getBoundingClientRect();
    const n = Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - r.left) / r.width) * bars.length)));
    if (n !== i) select(n);
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = Math.max(0, Math.min(bars.length - 1, i + d));
    select(n);
    colRefs.current[n]?.focus();
  };

  const cur = bars[i];
  return (
    <section className={`card${className ? ` ${className}` : ''}`} aria-label="グラフ">
      <div className="label">{title}</div>
      <div className="ui-readout" aria-live="polite">
        <span className="small muted">{cur?.text}</span>
        <span className="ui-readout__val num">
          <Duration sec={(cur?.minutes ?? 0) * 60} />
        </span>
      </div>
      <div className="ui-chart" data-view={view}>
        <div
          className="ui-chart__plot"
          ref={plotRef}
          onPointerDown={(e) => {
            pressing.current = true;
            pick(e);
          }}
          onPointerMove={(e) => {
            if (pressing.current) pick(e);
          }}
          onPointerUp={() => (pressing.current = false)}
          onPointerCancel={() => (pressing.current = false)}
          onPointerLeave={() => (pressing.current = false)}
        >
          <div className="ui-chart__gl ui-chart__gl--top" />
          <div className="ui-chart__gl ui-chart__gl--mid" />
          <div className="ui-chart__gl ui-chart__gl--base" />
          <div className="ui-chart__cols" role="group" aria-label="棒グラフ" onKeyDown={onKey}>
            {bars.map((b, n) => (
              <button
                key={n}
                type="button"
                className="ui-chart__col"
                ref={(el) => {
                  colRefs.current[n] = el;
                }}
                aria-pressed={n === i}
                tabIndex={n === i ? 0 : -1}
                aria-label={`${b.text} ${formatHM(b.minutes * 60)}`}
                onClick={(e) => {
                  // 指・マウスの押下は、plot の onPointerDown が押した位置で選んでいる(重なるボタンに邪魔されない)。
                  // ここは、キーボード・読み上げからの操作(detail=0)だけ
                  if (e.detail === 0) select(n);
                }}
              >
                <div
                  className={`ui-chart__bar${b.today ? ' is-today' : ''}${b.minutes === 0 ? ' is-zero' : ''}`}
                  style={{ height: !grown || b.minutes === 0 ? (b.minutes === 0 ? '2px' : 0) : `${(b.minutes / top) * 100}%` }}
                />
              </button>
            ))}
          </div>
        </div>
        <div className="ui-chart__yaxis" aria-hidden="true">
          <span className="ui-chart__yl ui-chart__yl--top">{formatAxisMin(top)}</span>
          <span className="ui-chart__yl ui-chart__yl--mid">{formatAxisMin(top / 2)}</span>
        </div>
        <div className="ui-chart__xaxis" aria-hidden="true">
          {bars.map((b, n) => (
            <div key={n} className={`ui-chart__xc${n === i ? ' is-on' : ''}`}>
              {b.xLabel ? <span>{b.xLabel}</span> : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
