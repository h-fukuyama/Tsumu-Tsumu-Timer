// デザインPoC(design/poc)を、手元のブラウザで見るための簡易サーバー。
// 使い方: npm run design   →  http://127.0.0.1:5180/
// 追加のインストールは不要。127.0.0.1 だけで待ち受けるため、外部からはアクセスできない。
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./poc/', import.meta.url));
const port = Number(process.argv[2] ?? 5180);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/plain; charset=utf-8',
};

http
  .createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = normalize(join(root, path === '/' ? 'index.html' : path));
      if (!file.startsWith(normalize(root))) throw new Error('forbidden');
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  })
  .listen(port, '127.0.0.1', () => console.log(`デザインPoC: http://127.0.0.1:${port}/`));
