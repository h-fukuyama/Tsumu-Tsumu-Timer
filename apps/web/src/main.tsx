import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

// フォント(古書): 見出し=Zen Old Mincho(700)、本文=Klee One(400/600)、数字=Courier Prime(400/700)。
// 日本語は、unicode-range で分割(サブセット)されていて、画面に出た文字を含む分だけ読み込まれる。
// (vite.config.ts の fontsourceSlim が、使わない言語と .woff を取り除く)
import '@fontsource/zen-old-mincho/700.css';
import '@fontsource/klee-one/400.css';
import '@fontsource/klee-one/600.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/700.css';

import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

import { App } from './App';
import { RepoProvider } from './data/RepoProvider';

// RepoProvider は、URL の ?reset=1 などを読んで取り除くため、ルーターより外に置く
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RepoProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </RepoProvider>
  </StrictMode>,
);
