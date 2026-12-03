import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * @fontsource の CSS から、使わないものを取り除く(配信するファイルを減らす)。
 * - キリル・ギリシャ・ラテン拡張・ベトナム語の分割
 * - .woff(.woff2 だけで足りる)
 * 日本語・ラテンは、unicode-range の分割のまま残るので、画面に出た文字を含む分だけ読み込まれる。
 */
function fontsourceSlim(): Plugin {
  return {
    name: 'fontsource-slim',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]!.replaceAll('\\', '/');
      if (!/node_modules\/@fontsource\/[^/]+\/\d+\.css$/.test(file)) return null;
      const out = code
        .replace(/\/\* [^*]*-(?:cyrillic|greek|greek-ext|latin-ext|vietnamese)-\d+-normal \*\/\s*@font-face \{[^}]*\}\s*/g, '')
        .replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/g, '');
      return { code: out, map: null };
    },
  };
}

export default defineConfig({
  plugins: [
    fontsourceSlim(),
    react(),
    // PWA(REQ-016): ホーム画面に追加して全画面で起動できるようにする。
    // アイコン: icon.svg(任意の大きさ)、192/512px のPNG、角を切り取られても欠けない maskable、iPhone用 apple-touch-icon.png(180px)。
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Tsumu Tsumu Timer',
        short_name: 'Tsumu Tsumu',
        description: '読書・勉強などに使った時間を、タスクごとに計測する',
        lang: 'ja',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        background_color: '#090b12',
        theme_color: '#090b12',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        // 日本語フォントは分割された多数のファイルなので、事前保存はせず、使われたものを実行時に保存する
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\.(woff2?|ttf)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'fonts', expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 365 } },
          },
        ],
      },
    }),
  ],
  server: {
    // 開発中は、APIサーバー(wrangler dev、8787番)へ転送する
    proxy: { '/api': 'http://localhost:8787' },
  },
});
