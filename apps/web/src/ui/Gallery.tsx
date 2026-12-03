import { useState } from 'react';
import {
  Avatar,
  BackLink,
  BarChart,
  Bento,
  Button,
  Card,
  Chip,
  Dialog,
  Duration,
  Field,
  PeriodNav,
  PinPad,
  Segmented,
  SectionTitle,
  Sheet,
  Stamp,
  StatusBadge,
  Stepper,
  Switch,
  Ticks,
  TopBar,
  formatDuration,
  usePageTitle,
  useToast,
  type ChartBar,
} from '.';

/** 開発中だけの部品の一覧(/__ui)。本番のビルドには含まれない。見た目の確認と、画面担当が部品の使い方を見る用。 */
export default function Gallery() {
  usePageTitle('部品の一覧');
  const toast = useToast();
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [sw, setSw] = useState(true);
  const [seg, setSeg] = useState<'day' | 'week' | 'month'>('week');
  const [sec, setSec] = useState(4200);
  const [pinMsg, setPinMsg] = useState('');
  const [cat, setCat] = useState('all');
  const week: ChartBar[] = ['月', '火', '水', '木', '金', '土', '日'].map((d, i) => ({
    minutes: [90, 0, 135, 80, 175, 215, 135][i] ?? 0,
    text: `12/${i}(${d})`,
    xLabel: d,
    today: i === 6,
  }));

  return (
    <div className="page" data-screen="gallery">
      <TopBar side="1 / 2">
        <BackLink to="/">戻る</BackLink>
      </TopBar>
      <h1 className="h1">部品の一覧</h1>

      <section className="stack" data-section="status">
        <SectionTitle>状態</SectionTitle>
        <div className="cluster" style={{ flexWrap: 'wrap' }}>
          <StatusBadge kind="running" />
          <StatusBadge kind="paused" />
          <StatusBadge kind="hold" />
          <StatusBadge kind="done" />
          <Chip>読書</Chip>
          <Stamp />
          <Avatar name="たろう" />
        </div>
        <Ticks />
      </section>

      <section className="stack" data-section="buttons">
        <SectionTitle>ボタン</SectionTitle>
        <Button variant="primary" block>
          新規
        </Button>
        <Button block>再開</Button>
        <Button variant="ghost" block>
          今回はここまで
        </Button>
        <Button variant="danger" block>
          削除
        </Button>
        <div className="cluster">
          <Button size="sm">−5分</Button>
          <Button size="round" variant="primary">
            中断
          </Button>
          <Button disabled>無効</Button>
        </div>
      </section>

      <section className="stack" data-section="cards">
        <SectionTitle>カード</SectionTitle>
        <Bento>
          <Card>
            <div className="label">1回の平均</div>
            <div className="h1">
              <Duration sec={2520} />
            </div>
          </Card>
          <Card>
            <div className="label">最も多い曜日</div>
            <div className="h1">土曜日</div>
          </Card>
          <Card tint className="span-2">
            <div className="label">今週の合計</div>
            <div className="h1">
              <Duration sec={49800} />
            </div>
          </Card>
        </Bento>
        <Card>
          <ul className="list">
            <li>
              <div className="grow">
                <div className="h2 ellipsis">読書 / 吾輩は猫である</div>
                <div className="small muted">
                  合計 <span className="num">1:30:00</span> ・ 1回
                </div>
              </div>
              <StatusBadge kind="hold" />
            </li>
            <li>
              <div className="grow">
                <div className="h2 ellipsis">読書 / 坊っちゃん</div>
              </div>
              <StatusBadge kind="done" />
            </li>
          </ul>
        </Card>
      </section>

      <section className="stack" data-section="form">
        <SectionTitle>入力・切替</SectionTitle>
        <Field label="ニックネーム" placeholder="例: たろう" defaultValue="" error="" />
        <Field label="詳細" error="同じ名前のタスクがあります。別の名前にしてください" defaultValue="三四郎" />
        <Field label="メモ" multiline placeholder="気づいたこと、ここまで進んだ範囲など" />
        <div className="cluster between">
          <span>計測中に画面を消さない</span>
          <Switch checked={sw} onChange={setSw} aria-label="計測中に画面を消さない" />
        </div>
        <Segmented
          label="集計の単位"
          value={seg}
          onChange={setSeg}
          options={[
            { value: 'day', label: '日' },
            { value: 'week', label: '週' },
            { value: 'month', label: '月' },
          ]}
        />
        <Segmented
          variant="box"
          label="集計の単位(角)"
          value={seg}
          onChange={setSeg}
          options={[
            { value: 'day', label: '日' },
            { value: 'week', label: '週' },
            { value: 'month', label: '月' },
          ]}
        />
        <div className="cluster">
          <Chip pressed={cat === 'all'} onClick={() => setCat('all')}>
            すべて
          </Chip>
          <Chip pressed={cat === 'read'} onClick={() => setCat('read')}>
            読書
          </Chip>
        </div>
      </section>

      <section className="stack" data-section="stepper">
        <SectionTitle>時間を短くする</SectionTitle>
        <Stepper valueSec={sec} maxSec={7200} onChange={setSec} label="記録する時間" />
        <p className="small muted">いまの値 {formatDuration(sec)}</p>
      </section>

      <section className="stack" data-section="chart">
        <SectionTitle>グラフ</SectionTitle>
        <PeriodNav label="今週" range="11/30〜12/6" prevLabel="前の週" nextLabel="次の週" onPrev={() => undefined} onNext={() => undefined} nextDisabled />
        <BarChart title="日別" bars={week} view="week" resetKey="week0" />
      </section>

      <section className="stack" data-section="layers">
        <SectionTitle>シート・ダイアログ・通知</SectionTitle>
        <Button onClick={() => setSheet(true)}>シートを開く</Button>
        <Button onClick={() => setDialog(true)}>ダイアログを開く</Button>
        <Button onClick={() => toast('保存しました')}>通知を出す</Button>
      </section>

      <section className="stack" data-section="pin">
        <SectionTitle>PIN</SectionTitle>
        <PinPad
          message={pinMsg}
          onInput={() => setPinMsg('')}
          onComplete={(pin) => {
            if (pin === '123456') {
              toast('ログインしました');
              return;
            }
            setPinMsg('ニックネームまたはPINが違います');
            return false;
          }}
        />
      </section>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="中断します" description="勉強 / 英語 ・ 4回目">
        <Button variant="primary" block onClick={() => setSheet(false)}>
          一時的に中断
        </Button>
        <Button block onClick={() => setSheet(false)}>
          今回はここまで
        </Button>
        <Button variant="ghost" block onClick={() => setSheet(false)}>
          キャンセル
        </Button>
      </Sheet>
      <Dialog open={dialog} onClose={() => setDialog(false)} title="この回の記録を削除しますか?" description="削除すると元に戻せません。">
        <Button variant="danger" block onClick={() => setDialog(false)}>
          削除する
        </Button>
        <Button variant="ghost" block data-autofocus onClick={() => setDialog(false)}>
          やめる
        </Button>
      </Dialog>
    </div>
  );
}
