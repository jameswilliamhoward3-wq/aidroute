// Deterministic static build: fixed file list, sorted paths, content hashes, no timestamps.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const INCLUDE = ['index.html', 'styles.css', 'app.js', 'agent-manifest.json', 'aidroute.network.json', 'links.json', '_headers', 'README.md', 'LICENSE', 'runtime', 'fixtures', 'venue'];

async function walk(p) {
  const s = await stat(join(ROOT, p));
  if (!s.isDirectory()) return [p];
  const names = (await readdir(join(ROOT, p))).filter((n) => !n.startsWith('.')).sort();
  return (await Promise.all(names.map((n) => walk(join(p, n))))).flat();
}

// peerUrl: the venue site base on its own https origin. Rewrites links.json (base + network name, section 3.2) and
// allowed_peers in the output only, so the nsDeploy reference loader gets the absolute URLs it requires.
export async function build(outDir, { peerUrl } = {}) {
  if (peerUrl !== undefined && !/^https:\/\/[^\s/?#@]+\/([^\s?#@]*\/)?$/.test(peerUrl)) throw new Error('peerUrl must be an https URL ending in /');
  const out = resolve(outDir);
  // rm -rf guard: never build into the source root or any folder that contains it.
  if (!relative(out, ROOT).startsWith('..')) throw new Error('Refusing to build into the source root or a parent of it');
  await rm(out, { recursive: true, force: true });
  const files = (await Promise.all(INCLUDE.map(walk))).flat().map((p) => p.split('\\').join('/')).sort();
  const entries = [];
  for (const path of files) {
    let buf = await readFile(join(ROOT, path));
    if (peerUrl && path === 'links.json') buf = Buffer.from(JSON.stringify({ version: 1, networks: { aidroute: { harborfield_venue_hours: `${peerUrl}harborfield_venue_hours` } } }, null, 2) + '\n');
    if (peerUrl && path === 'agent-manifest.json') buf = Buffer.from(JSON.stringify({ ...JSON.parse(buf), allowed_peers: [peerUrl] }, null, 2) + '\n');
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), buf);
    entries.push({ path, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') });
  }
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const manifest = { name: pkg.name, version: pkg.version, files: entries, totalBytes: entries.reduce((a, e) => a + e.bytes, 0) };
  await writeFile(join(out, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const m = await build(process.argv[2] || join(ROOT, 'dist'), { peerUrl: process.env.PEER_URL || undefined });
  console.log(`Built ${m.files.length} files, ${m.totalBytes} bytes, version ${m.version}`);
}
