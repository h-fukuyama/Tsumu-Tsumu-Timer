import { formatDuration } from './format';

export interface StepperProps {
  /** いま記録する時間(秒) */
  valueSec: number;
  /** 元の時間(秒)。これより長くはできない(BR-04, BR-11)。時間を増やす入力は、ここには作らない */
  maxSec: number;
  onChange: (sec: number) => void;
  /** 最小(秒。既定 60=1分。元の時間が1分未満なら、元の時間) */
  minSec?: number;
  /** ボタン1回の刻み(秒。既定 300=5分) */
  stepSec?: number;
  /** スライダーの読み上げの名前(例: 「記録する時間」) */
  label: string;
  /** 「元の時間より長くはできません」の文言(既定。合計の画面では「元の合計より…」) */
  note?: string;
  /** 「元の時間から 0:05:00 短くしています」の「元の時間」を言い換える(既定「元の時間」) */
  baseLabel?: string;
  className?: string;
}

/**
 * 時間を短くする部品(−5分 / 値 / +5分、スライダー)。短くするだけで、元の時間までしか戻せない。
 * 値の出力は <output>(読み上げあり)。ボタンは44px以上。
 * 使う画面: 今回はここまで(S06)、タスクの完了(S07)、時間を短くするシート(S10)。
 */
export function Stepper({ valueSec, maxSec, onChange, minSec, stepSec = 300, label, note = '元の時間より長くはできません', baseLabel = '元の時間', className }: StepperProps) {
  const min = Math.min(minSec ?? 60, maxSec);
  const clamp = (v: number) => Math.max(min, Math.min(maxSec, Math.round(v)));
  const value = clamp(valueSec);
  const dec = Math.floor(stepSec / 60);
  // スライダーは、元の時間が分の倍数なら秒そのもので動かす。倍数でないとき(2:00:01 など)は、
  // 「分の刻みの番号」で動かす(秒のままだと、Endが元の時間に届かず、1秒手前の分で止まるため)
  const aligned = (maxSec - min) % 60 === 0;
  const lastIdx = Math.max(0, Math.ceil((maxSec - min) / 60));
  const idx = value >= maxSec ? lastIdx : Math.round((value - min) / 60);
  const sliderMin = aligned ? min : 0;
  const sliderMax = aligned ? maxSec : lastIdx;
  const sliderStep = aligned ? 60 : 1;
  const sliderValue = aligned ? value : idx;
  return (
    <div className={`ui-stepper${className ? ` ${className}` : ''}`}>
      <div className="ui-stepper__row">
        <button type="button" className="btn btn--sm" aria-label={`${dec}分短くする`} disabled={value <= min} onClick={() => onChange(clamp(value - stepSec))}>
          −{dec}分
        </button>
        <output className="ui-stepper__value num" aria-live="polite">
          {formatDuration(value)}
        </output>
        <button type="button" className="btn btn--sm" aria-label={`${dec}分長くする(${baseLabel}まで)`} disabled={value >= maxSec} onClick={() => onChange(clamp(value + stepSec))}>
          +{dec}分
        </button>
      </div>
      <div className="ui-stepper__diff num">{value < maxSec ? `${baseLabel}から ${formatDuration(maxSec - value)} 短くしています` : `${baseLabel}のまま`}</div>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={formatDuration(value)}
        min={sliderMin}
        max={sliderMax}
        step={sliderStep}
        value={sliderValue}
        onChange={(e) => onChange(clamp(aligned ? Number(e.target.value) : min + Number(e.target.value) * 60))}
      />
      <div className="ui-stepper__scale num">
        <span>{formatDuration(min)}</span>
        <span>{formatDuration(maxSec)}</span>
      </div>
      <p className="note">{note}</p>
    </div>
  );
}
