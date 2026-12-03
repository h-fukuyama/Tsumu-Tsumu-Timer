import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';

type CommonFieldProps = {
  /** 見出しのラベル(小さな文字)。labelHidden で、読み上げだけにできる */
  label?: string;
  labelHidden?: boolean;
  /** エラーの文言(あると赤で表示し、aria-invalid を付ける)。ない間も、高さを確保して画面が動かない */
  error?: string;
  /** エラーの行を、エラーがないときは詰める */
  collapseError?: boolean;
};

export type FieldProps = CommonFieldProps &
  (({ multiline?: false } & InputHTMLAttributes<HTMLInputElement>) | ({ multiline: true } & TextareaHTMLAttributes<HTMLTextAreaElement>));

/**
 * 入力欄(ラベル+入力+エラー)。高さ52px(textarea は96px)。
 * 例: <Field label="ニックネーム" value={v} onChange={(e) => setV(e.target.value)} error={err} />
 */
export function Field(props: FieldProps) {
  const { label, labelHidden, error, collapseError, multiline, className, id: idProp, ...rest } = props as CommonFieldProps & {
    multiline?: boolean;
    className?: string;
    id?: string;
  } & Record<string, unknown>;
  const auto = useId();
  const id = idProp ?? auto;
  const errId = `${id}-err`;
  const common = {
    id,
    className: `field${className ? ` ${className}` : ''}`,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errId : (rest['aria-describedby'] as string | undefined),
  };
  return (
    <div className="ui-field">
      {label ? (
        <label className={labelHidden ? 'sr-only' : 'label'} htmlFor={id}>
          {label}
        </label>
      ) : null}
      {multiline ? (
        <textarea {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)} {...common} />
      ) : (
        <input type="text" {...(rest as InputHTMLAttributes<HTMLInputElement>)} {...common} />
      )}
      {error || !collapseError ? (
        <p className="ui-field__err" id={errId} role={error ? 'alert' : undefined}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 静かなメッセージ(状態の案内・エラー)。読み上げ対象(role=status)。tone=muted で、案内の薄い色。 */
export function Message({ children, tone = 'error', className }: { children?: ReactNode; tone?: 'error' | 'muted'; className?: string }) {
  return (
    <p className={['ui-msg', tone === 'muted' && 'ui-msg--muted', className].filter(Boolean).join(' ')} role="status" aria-live="polite">
      {children}
    </p>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** 読み上げの名前(ラベルの id を渡すか、aria-label を渡す) */
  labelledBy?: string;
  'aria-label'?: string;
  describedBy?: string;
  disabled?: boolean;
  id?: string;
}

/** スイッチ(role=switch)。幅56px×高さ32px。行全体で押せるようにするときは、行側で onChange を呼ぶ。 */
export function Switch({ checked, onChange, labelledBy, describedBy, disabled, id, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      className="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-label={rest['aria-label']}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export interface SegmentedProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** グループの名前(読み上げ。例: 「集計の単位」) */
  label: string;
  /** pill=丸い切替(既定)、box=角のある切替(日・週・月、登録・ログイン) */
  variant?: 'pill' | 'box';
  className?: string;
}

/** 切替(日・週・月など)。ラジオボタンの代わり。押すとすぐ切り替わる。 */
export function Segmented<T extends string>({ options, value, onChange, label, variant = 'pill', className }: SegmentedProps<T>) {
  return (
    <div className={['segmented', variant === 'box' && 'segmented--box', className].filter(Boolean).join(' ')} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
