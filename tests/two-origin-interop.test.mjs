// Two real origins on loopback: the primary site on http://127.0.0.1:<a> and the venue peer site on
// http://localhost:<b>, each served with its own _headers. Exercises MVP Profile 0.3 section 3.2 with
// real HTTP fetch(). Run: node --test tests/two-origin-interop.test.mjs
// Needs permission to listen on loopback; sandboxes that forbid it get a skip with the reason.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as rt from '../runtime/agent-runtime.js';
import { serve } from './static-server.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PEER = 'harborfield_venue_hours';
const PURPOSE = 'venue-hours-lookup';
const KEY = 'sk-interop-LeakCanary-0123456789abcdef';

let primary, venue, skip = false;
try {
  venue = await serve(join(ROOT, 'venue'), { host: 'localhost' });
  // The primary publishes the same documents, pointed at the venue's real second origin.
  const manifest = JSON.parse(await readFile(join(ROOT, 'agent-manifest.json'), 'utf8'));
  manifest.allowed_peers = [`${venue.origin}/`];
  const links = { version: 1, networks: { aidroute: { [PEER]: `${venue.origin}/${PEER}` } } }; // section 3.2 URL
  primary = await serve(ROOT, { host: '127.0.0.1', overrides: { '/agent-manifest.json': JSON.stringify(manifest), '/links.json': JSON.stringify(links) } });
} catch (e) {
  skip = `cannot listen on loopback here (${e.code || e.message}); run outside the sandbox`;
}
after(async () => { await primary?.close(); await venue?.close(); });

const PAGE = () => `${primary.origin}/index.html`;
const get = async (url) => rt.fetchPublicJson(url);
const caller = async () => {
  const manifest = rt.validateManifest(await get(`${primary.origin}/agent-manifest.json`));
  const network = rt.validateNetwork(await get(`${primary.origin}/aidroute.network.json`), { actions: (await import('../runtime/site-actions.js')).ACTIONS });
  const links = rt.validateLinks(await get(`${primary.origin}/links.json`));
  return { manifest, network, links };
};
const load = async (c, consent) => rt.loadPeerNetwork({ links: c.links, manifest: c.manifest, pageUrl: PAGE(), fromNetwork: 'aidroute', peerName: PEER, consent });

test('origins are really distinct', { skip }, () => {
  assert.notEqual(new URL(primary.origin).origin, new URL(venue.origin).origin);
  assert.match(primary.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(venue.origin, /^http:\/\/localhost:\d+$/);
});

test('cross-origin GETs of the peer manifest and network carry Access-Control-Allow-Origin: * and strict headers', { skip }, async () => {
  for (const p of ['/agent-manifest.json', '/venue_hours.network.json', '/links.json']) {
    const res = await fetch(`${venue.origin}${p}`, { headers: { origin: primary.origin } });
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('access-control-allow-origin'), '*', p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer', p);
    await res.json();
  }
  // The primary's own public artifacts are CORS-readable; its page and code are not.
  for (const [p, acao] of [['/agent-manifest.json', '*'], ['/aidroute.network.json', '*'], ['/links.json', '*'], ['/venue/venue_hours.network.json', '*'], ['/index.html', null], ['/app.js', null]]) {
    const res = await fetch(`${primary.origin}${p}`, { headers: { origin: venue.origin } });
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('access-control-allow-origin'), acao, p);
    await res.arrayBuffer();
  }
});

test('consented load fetches exactly two plain GETs from the peer and runs the network locally', { skip }, async () => {
  const c = await caller();
  venue.log.length = 0;
  const peer = await load(c, rt.makeConsent({ granted: true, origin: venue.origin, purpose: PURPOSE }));
  assert.deepEqual(venue.log.map((r) => `${r.method} ${r.path}`), ['GET /agent-manifest.json', 'GET /venue_hours.network.json']);
  for (const r of venue.log) {
    for (const h of ['authorization', 'cookie', 'referer']) assert.equal(r.headers[h], undefined, h);
  }
  const slyData = { access_needs: { stepFree: true }, selected_route: { planId: 'P-1' }, byok_key: KEY };
  const ok = rt.executePeerNetwork({ peer, input: { venue_id: 'V-MUSEUM' }, slyData, callerNetwork: c.network, router: { kind: 'byok' } });
  assert.equal(ok.status, 'ok');
  assert.deepEqual(ok.citations, ['VH-MUSEUM-2026W50']);
  assert.equal(ok.router, 'byok');
  assert.deepEqual(ok.sly_data_received, []);
  const refused = rt.executePeerNetwork({ peer, input: { venue_id: 'V-BANDSTAND' }, callerNetwork: c.network, router: { kind: 'builtin_deterministic' } });
  assert.equal(refused.reason, 'not_published');
  assert.equal(venue.log.length, 2, 'running the network makes no further requests');
  const wire = JSON.stringify(venue.log);
  for (const leak of [KEY, 'LeakCanary', 'V-MUSEUM', 'stepFree', 'P-1']) assert.ok(!wire.includes(leak), `peer server saw ${leak}`);
});

test('declined or mis-scoped consent stops before any request reaches the peer', { skip }, async () => {
  const c = await caller();
  venue.log.length = 0;
  for (const consent of [
    rt.makeConsent({ granted: false, origin: venue.origin, purpose: PURPOSE }),
    rt.makeConsent({ granted: true, origin: primary.origin, purpose: PURPOSE }),
  ]) {
    await assert.rejects(load(c, consent), { code: 'consent_required' });
  }
  await assert.rejects(load(c, rt.makeConsent({ granted: true, origin: venue.origin, purpose: 'ad-targeting' })), { code: 'purpose_not_permitted' });
  assert.equal(venue.log.filter((r) => r.path === '/venue_hours.network.json').length, 0, 'network never fetched without valid consent and purpose');
});

test('a peer outside allowed_peers is refused even when links.json points at it', { skip }, async () => {
  const c = await caller();
  venue.log.length = 0;
  const strict = { ...c.manifest, allowed_peers: ['./venue/'] };
  await assert.rejects(rt.loadPeerNetwork({ links: c.links, manifest: strict, pageUrl: PAGE(), fromNetwork: 'aidroute', peerName: PEER, consent: rt.makeConsent({ granted: true, origin: venue.origin, purpose: PURPOSE }) }), { code: 'peer_not_allowlisted' });
  assert.equal(venue.log.length, 0);
});
