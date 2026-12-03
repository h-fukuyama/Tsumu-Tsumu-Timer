import type { SVGProps } from 'react';

/**
 * 線のアイコン(PoC と同じ。stroke=currentColor、線の太さ1.7、角は丸く)。
 * 大きさは親のCSSで決める(.btn svg は 22px、.tab svg は 22px、.ui-back svg は 20px)。
 * 飾りなので aria-hidden。意味はそばの文字で伝える。
 */
type P = SVGProps<SVGSVGElement>;

function Svg({ children, ...rest }: P) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

/** 計測(タブ) */
export const IconTimer = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="13" r="7.5" />
    <path d="M12 9v4.2l2.6 1.6M9.5 3h5" />
  </Svg>
);
/** 記録(タブ) */
export const IconChart = (p: P) => (
  <Svg {...p}>
    <path d="M5 20V10M12 20V4M19 20v-7" />
  </Svg>
);
/** みんな(タブ) */
export const IconUsers = (p: P) => (
  <Svg {...p}>
    <circle cx="9" cy="9" r="3.2" />
    <path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M16 6.2a3 3 0 0 1 0 5.6M17.5 14.6c1.8.5 3 1.9 3.5 4.4" />
  </Svg>
);
/** 設定(タブ) */
export const IconSettings = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
  </Svg>
);
/** 戻る(左向きの山) */
export const IconBack = (p: P) => (
  <Svg {...p}>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </Svg>
);
/** 左(期間の移動) */
export const IconPrev = (p: P) => (
  <Svg {...p}>
    <path d="M14.5 6l-6 6 6 6" />
  </Svg>
);
/** 右(期間の移動) */
export const IconNext = (p: P) => (
  <Svg {...p}>
    <path d="M9.5 6l6 6-6 6" />
  </Svg>
);
/** 行の右の山(押すと進む) */
export const IconChevron = (p: P) => (
  <Svg {...p}>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);
export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
/** 再開(ホームの入口) */
export const IconRestart = (p: P) => (
  <Svg {...p}>
    <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4.5v4h4" />
  </Svg>
);
export const IconPause = (p: P) => (
  <Svg {...p}>
    <path d="M9 6v12M15 6v12" />
  </Svg>
);
export const IconPlay = (p: P) => (
  <Svg {...p}>
    <path d="M8.5 5.5v13l10-6.5z" />
  </Svg>
);
export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="M6.5 12.5l3.5 3.5 7.5-8" />
  </Svg>
);
/** PINの1つ戻す */
export const IconBackspace = (p: P) => (
  <Svg {...p}>
    <path d="M9 5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H9L3 12Z" />
    <path d="M12.5 9.5l5 5M17.5 9.5l-5 5" />
  </Svg>
);
/** アプリの印(ログイン画面) */
export const IconLogo = (p: P) => (
  <Svg strokeWidth={2} viewBox="0 0 48 48" {...p}>
    <circle cx="24" cy="26" r="17" />
    <path d="M24 26v-9M24 26l5.5 3.2" />
    <path d="M21 4.5h6M24 4.5V9" />
  </Svg>
);
