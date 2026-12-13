// Test helper: a Cloudflare Pages-style `_headers` reader and a minimal static file server.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, resolve, extname, sep } from 'node:path';

export function parseHeaders(text) {
  const rules = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { rules.push({ pattern: line.trim(), headers: [] }); continue; }
    const i = line.indexOf(':');
    rules.at(-1).headers.push([line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]);
  }
  return rules;
}

// Every matching rule applies; a header set twice is joined with ", " (as Cloudflare does).
export function headersFor(rules, path) {
  const out = {};
  for (const r of rules) {
    const re = new RegExp(`^${r.pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    if (!re.test(path)) continue;
    for (const [k, v] of r.headers) out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.md': 'text/markdown' };

// Serves `root` on host:0 with headers from `<root>/_headers`. `overrides` maps a path to a body.
export async function serve(root, { host, overrides = {} }) {
  const rules = parseHeaders(await readFile(join(root, '_headers'), 'utf8'));
  const log = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    log.push({ method: req.method, path, headers: { ...req.headers } });
    let body = overrides[path];
    if (body === undefined) {
      const file = resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`);
      if (!file.startsWith(resolve(root) + sep)) { res.writeHead(403).end(); return; }
      try { body = await readFile(file); } catch { res.writeHead(404).end(); return; }
    }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', ...headersFor(rules, path) });
    res.end(body);
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, host, ok); });
  return { origin: `http://${host}:${server.address().port}`, log, close: () => new Promise((ok) => server.close(ok)) };
}
