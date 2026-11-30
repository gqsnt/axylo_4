// Serves apps/gallery/dist with the gallery's real Content Security Policy as an HTTP header.
// Usage: node apps/gallery/serve.mjs [--port 4318] [--host 127.0.0.1]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

/** Starts the server; resolves to `{ url, close }`. `port: 0` picks a free port (for the gate script). */
export function serve({ port = 4318, host = '127.0.0.1', dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'dist') } = {}) {
  const base = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let file = path.resolve(base, '.' + decodeURIComponent(url.pathname));
    // Never leave the dist folder; the gallery routes live in the hash, so every unknown path is a 404.
    if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain', 'content-security-policy': CSP }).end('not found'); return; }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(port, host, () => {
    const address = server.address();
    resolve({ url: `http://${host}:${typeof address === 'object' && address ? address.port : port}/`, close: () => new Promise(r => server.close(r)) });
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const { url } = await serve({ port: Number(arg('--port') ?? 4318), host: arg('--host') ?? '127.0.0.1' });
  console.log(`gallery: serving ${url} with CSP: ${CSP}`);
}
