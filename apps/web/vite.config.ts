import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    // PWA(REQ-016): ホーム画面に追加して全画面で起動できるようにする。
    // TODO: iPhone用のアイコン(apple-touch-icon.png、180x180)と、192/512px のPNGアイコンを用意する。
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: '自己研鑽タイマー',
        short_name: '自己研鑽',
        description: '読書・勉強などに使った時間を、タスクごとに計測する',
        lang: 'ja',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        background_color: '#f6f5f2',
        theme_color: '#2f6f5e',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
  server: {
    // 開発中は、APIサーバー(wrangler dev、8787番)へ転送する
    proxy: { '/api': 'http://localhost:8787' },
  },
});
