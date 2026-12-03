import { splitHM } from './format';

/**
 * 数字+単位で時間を出す(数字は等幅、単位は本文フォントで小さく)。
 * 例: sec={8100} → 「2時間15分」、sec={0} → 「0分」、sec={10800} → 「3時間」。分に切り捨てる。
 * 大きさは親の font-size で決まる。単位の大きさは --u(既定 0.85em)で変えられる。
 */
export function Duration({ sec, className }: { sec: number; className?: string }) {
  const { h, m } = splitHM(sec);
  return (
    <span className={className}>
      {h > 0 && (
        <>
          <span className="num">{h}</span>
          <span className="unit">時間</span>
        </>
      )}
      {(m > 0 || h === 0) && (
        <>
          <span className="num">{m}</span>
          <span className="unit">分</span>
        </>
      )}
    </span>
  );
}
