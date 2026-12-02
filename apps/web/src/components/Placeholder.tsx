/** 未実装の画面の枠。画面設計.md の画面IDを表示して、実装の対応を分かりやすくする */
export function Placeholder(props: { title: string; screen: string; children?: React.ReactNode }) {
  return (
    <section className="page">
      <h1>{props.title}</h1>
      <p className="muted">
        未実装です(画面設計 {props.screen})。
      </p>
      {props.children}
    </section>
  );
}
