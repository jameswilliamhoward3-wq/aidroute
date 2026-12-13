// AidRoute v0.2.1 conformance suite (MVP Profile 0.3). Run: node --test tests/conformance.test.mjs
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as rt from '../runtime/agent-runtime.js';
import { createSiteActions, ACTIONS } from '../runtime/site-actions.js';
import { build } from '../scripts/build.mjs';
import { parseHeaders, headersFor } from './static-server.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));
const text = (p) => readFile(join(ROOT, p), 'utf8');

const manifest = await json('agent-manifest.json');
const network = await json('aidroute.network.json');
const links = await json('links.json');
const fixture = await json('fixtures/harborfield-v1.json');
const venueManifest = await json('venue/agent-manifest.json');
const venueNetwork = await json('venue/venue_hours.network.json');
const venueLinks = await json('venue/links.json');
const PAGE = 'https://aidroute.example/index.html';
const ORIGIN = 'https://aidroute.example';
const VENUE = `${ORIGIN}/venue/`;
const PEER = 'harborfield_venue_hours';
const PURPOSE = 'venue-hours-lookup';
const KEY = 'sk-test-AidRouteSecret-0123456789abcdef';
const clone = (v) => JSON.parse(JSON.stringify(v));
const verifierTool = (n = network) => rt.toolOfClass(n, 'aidroute.verify_plan');
const planSchema = verifierTool().function.parameters;
const req = (to = 'N-MUSEUM', extra = {}) => ({ from: 'N-STATION', to, constraints: { stepFree: true, minCrossingGrade: 'B', ...extra } });
const run = (request, status = {}, plan = (r) => rt.planRoute(fixture, r, status), trace) =>
  rt.runNetwork({ network, fixture, request, status, planner: plan, trace });

// A fake web: URL -> document. Records every request so tests can prove what reached the peer.
function web(docs) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (!Object.prototype.hasOwnProperty.call(docs, url)) return { ok: false, status: 404, text: async () => '' };
    const body = typeof docs[url] === 'string' ? docs[url] : JSON.stringify(docs[url]);
    return { ok: true, status: 200, text: async () => body };
  };
  return { fetchImpl, calls };
}
const venueDocs = (mutate = () => {}) => {
  const d = { m: clone(venueManifest), n: clone(venueNetwork), l: clone(venueLinks) };
  mutate(d);
  return { [`${VENUE}agent-manifest.json`]: d.m, [`${VENUE}venue_hours.network.json`]: d.n, [`${VENUE}links.json`]: d.l };
};
const consent = (origin = ORIGIN, purpose = PURPOSE) => rt.makeConsent({ granted: true, origin, purpose });
const load = (w, opts = {}) => rt.loadPeerNetwork({ links, manifest, pageUrl: PAGE, fromNetwork: 'aidroute', peerName: PEER, consent: consent(), fetchImpl: w.fetchImpl, ...opts });
const exec = (peer, opts = {}) => rt.executePeerNetwork({ peer, input: { venue_id: 'V-MUSEUM' }, callerNetwork: network, router: { kind: 'builtin_deterministic' }, ...opts });

describe('AC1: MVP Profile 0.3 documents (manifest, Neuro SAN HOCON JSON, links.json, _headers)', () => {
  test('primary manifest, network, links and fixture are valid and agree', () => {
    assert.doesNotThrow(() => rt.validateManifest(manifest));
    assert.doesNotThrow(() => rt.checkNetworkEntry(manifest.networks[0], rt.validateNetwork(network, { actions: ACTIONS })));
    assert.doesNotThrow(() => rt.validateLinks(links));
    assert.doesNotThrow(() => rt.validateFixture(fixture));
  });
  test('venue peer manifest and network are valid under the peer-only tool kinds', () => {
    assert.doesNotThrow(() => rt.validateManifest(venueManifest));
    assert.doesNotThrow(() => rt.checkNetworkEntry(venueManifest.networks[0], rt.validateNetwork(venueNetwork, { actions: {}, kinds: ['table'] })));
    assert.doesNotThrow(() => rt.validateLinks(venueLinks));
  });
  test('top-level shapes match the profile exactly', () => {
    for (const m of [manifest, venueManifest]) {
      assert.equal(typeof m.brand, 'string', 'brand is a display string, as in the reference pizza manifest');
      assert.equal(m.linking.protocol, 'nsdeploy-link/v1');
      assert.equal(m.deployment.mode, 'static', 'reference engine skips the dynamic /_nsdeploy/links POST only for mode static');
      assert.equal(m.peer_policy.mode, 'closed');
      assert.deepEqual(Object.keys(m.networks[0]).sort(), ['description', 'front_man', 'hocon', 'name', 'sample_queries', 'tags']);
    }
    assert.deepEqual(Object.keys(manifest).sort(), ['about', 'actions', 'agent_mcp', 'allowed_peers', 'brand', 'deployment', 'linking', 'llm_router', 'networks', 'peer_policy']);
    assert.equal(venueManifest.actions, undefined, 'the venue peer registers no site actions');
    assert.deepEqual(Object.keys(network).sort(), ['commondefs', 'link_slots', 'llm_config', 'max_steps', 'metadata', 'tools']);
    assert.deepEqual(Object.keys(venueNetwork).sort(), ['commondefs', 'llm_config', 'max_steps', 'metadata', 'tools']);
    for (const n of [network, venueNetwork]) assert.equal(n.llm_config.model_name, undefined, 'no model name is pushed down to the caller router');
    assert.deepEqual(links, { version: 1, networks: { aidroute: { harborfield_venue_hours: './venue/harborfield_venue_hours' } } });
  });
  test('front man aidroute_planner feeds the verifier, website_* actions and the linked peer, denying sly_data', () => {
    const fm = rt.frontMan(network);
    assert.equal(fm.name, 'aidroute_planner');
    assert.equal(manifest.networks[0].front_man, 'aidroute_planner');
    assert.deepEqual(fm.tools, ['website_get_route_graph', 'website_get_status', 'website_get_user_constraints', 'evidence_closure_verifier', 'harborfield_venue_hours']);
    assert.deepEqual(rt.linkSlots(network), ['harborfield_venue_hours']);
    assert.equal(verifierTool().name, 'evidence_closure_verifier');
    assert.deepEqual(fm.allow, { to_downstream: { sly_data: [] }, from_downstream: { sly_data: [] } });
    assert.equal(manifest.peer_policy.sly_data, 'deny_by_default');
    assert.match(rt.instructionsFor(network, fm), /fictional city of Harborfield/);
    assert.doesNotMatch(rt.instructionsFor(network, fm), /\{city\}|\{grade_rule\}/);
  });
  test('manifest actions.agentTools are exactly the read actions, and the network names each as a toolbox tool', () => {
    const reads = Object.keys(ACTIONS).filter((n) => ACTIONS[n].mode === 'read');
    assert.deepEqual(manifest.actions.agentTools, reads.map((n) => n.slice('website_'.length)));
    assert.equal(manifest.actions.module, './runtime/site-actions.js');
    assert.deepEqual(network.tools.filter((t) => t.toolbox).map((t) => t.toolbox), reads);
    for (const [name, def] of Object.entries(ACTIONS)) { assert.match(name, /^website_/); assert.ok(def.description, name); }
    assert.ok(!manifest.actions.agentTools.includes('select_route'), 'the write action is never an agent tool');
  });
  test('_headers: CORS on public agent artifacts only, strict security headers everywhere', async () => {
    const rules = parseHeaders(await text('_headers'));
    for (const p of ['/agent-manifest.json', '/aidroute.network.json', '/links.json', '/venue/agent-manifest.json', '/venue/venue_hours.network.json', '/venue/links.json']) {
      assert.equal(headersFor(rules, p)['access-control-allow-origin'], '*', p);
    }
    for (const p of ['/', '/index.html', '/app.js', '/fixtures/harborfield-v1.json']) assert.equal(headersFor(rules, p)['access-control-allow-origin'], undefined, p);
    const h = headersFor(rules, '/agent-manifest.json');
    assert.equal(h['referrer-policy'], 'no-referrer');
    assert.equal(h['x-content-type-options'], 'nosniff');
    assert.match(h['content-security-policy'], /default-src 'self'.*form-action 'none'/);
    const venue = headersFor(parseHeaders(await text('venue/_headers')), '/venue_hours.network.json');
    assert.equal(venue['access-control-allow-origin'], '*');
    assert.equal(venue['referrer-policy'], 'no-referrer');
  });
  test('fixture is explicitly synthetic and declares no personal data', () => {
    assert.equal(fixture.synthetic, true);
    assert.equal(fixture.personalData, 'none');
    assert.match(fixture.disclaimer, /fictional/i);
    assert.throws(() => rt.validateFixture({ ...fixture, synthetic: false }), { code: 'fixture_invalid' });
  });
});

describe('AC2: grounded route resolution cites fixture IDs', () => {
  test('default step-free route uses the footbridge lifts and is verified', async () => {
    const r = await run(req());
    assert.equal(r.accepted, true);
    assert.equal(r.plan.status, 'route');
    assert.deepEqual(r.plan.segmentIds, ['S-STATION-QUAY', 'S-QUAY-BRIDGE-LIFT', 'S-BRIDGE-SPAN', 'S-BRIDGE-MUSEUM-LIFT']);
    assert.equal(r.plan.totalLengthM, 400);
    const ids = rt.indexFixture(fixture);
    for (const c of r.plan.citations) assert.ok(ids.has(c), `${c} must exist in fixture`);
    for (const id of ['L-BRIDGE-W', 'L-BRIDGE-E', ...r.plan.segmentIds]) assert.ok(r.plan.citations.includes(id), id);
  });
  test('without the step-free need the shorter stair segment is allowed', () => {
    const p = rt.planRoute(fixture, req('N-MUSEUM', { stepFree: false }));
    assert.ok(p.segmentIds.includes('S-QUAY-BRIDGE-STAIRS'));
    assert.equal(p.totalLengthM, 380);
  });
  test('verifier rejects invented IDs, broken paths, uncited lifts and wrong lengths', async () => {
    const good = rt.planRoute(fixture, req());
    const cases = {
      grounding: { ...good, citations: [...good.citations, 'S-SECRET-TUNNEL'] },
      continuity: { ...good, segmentIds: ['S-STATION-QUAY', 'S-BRIDGE-SPAN', 'S-BRIDGE-MUSEUM-LIFT'] },
      citations_cover_route: { ...good, citations: good.citations.filter((c) => c !== 'L-BRIDGE-E') },
      length: { ...good, totalLengthM: 120 },
      schema: { ...good, extra: 'field' },
    };
    for (const [check, bad] of Object.entries(cases)) {
      const r = await run(req(), {}, () => bad);
      assert.equal(r.accepted, false, check);
      assert.equal(r.verification.checks.find((c) => c.check === check)?.ok, false, check);
    }
  });
  test('verifier rejects a route through a closed segment', async () => {
    const closedRoute = {
      status: 'route', from: 'N-STATION', to: 'N-MUSEUM', nodeIds: ['N-STATION', 'N-LIBRARY', 'N-MUSEUM'],
      segmentIds: ['S-STATION-LIBRARY', 'S-LIBRARY-MUSEUM'], totalLengthM: 450,
      citations: ['N-STATION', 'N-MUSEUM', 'S-STATION-LIBRARY', 'S-LIBRARY-MUSEUM', 'X-STATION-RD'], blockers: [], summary: 'shortcut',
    };
    const r = await run(req('N-MUSEUM', { minCrossingGrade: 'C' }), {}, () => closedRoute);
    assert.equal(r.accepted, false);
    assert.match(r.verification.checks.find((c) => c.check === 'access').detail, /C-LIBRARY-WORKS|closed/);
  });
});

describe('AC3: lift closure triggers a verified reroute', () => {
  test('east footbridge lift out of service reroutes via Old Market and Lantern Park', async () => {
    const r = await run(req(), { liftOverrides: { 'L-BRIDGE-E': 'out_of_service' } });
    assert.equal(r.accepted, true);
    assert.deepEqual(r.plan.segmentIds, ['S-STATION-QUAY', 'S-QUAY-MARKET', 'S-MARKET-PARK', 'S-PARK-MUSEUM']);
    assert.equal(r.plan.totalLengthM, 660);
    assert.ok(!r.plan.citations.includes('L-BRIDGE-E'));
  });
  test('the old lift route is rejected once the lift is reported down', async () => {
    const stale = rt.planRoute(fixture, req());
    const r = await run(req(), { liftOverrides: { 'L-BRIDGE-E': 'out_of_service' } }, () => stale);
    assert.equal(r.accepted, false);
    assert.match(r.verification.checks.find((c) => c.check === 'access').detail, /out of service/);
  });
});

describe('AC4: "no suitable route" is a first-class, verified outcome', () => {
  test('Observatory has no step-free access and the blockers are cited', async () => {
    const r = await run(req('N-OBSERVATORY'));
    assert.equal(r.accepted, true);
    assert.equal(r.plan.status, 'no_route');
    assert.deepEqual(r.plan.blockers.map((b) => b.id).sort(), ['C-CLIFF-PATH', 'S-MUSEUM-OBS-STEPS']);
    assert.ok(r.plan.citations.includes('S-PARK-OBS-PATH'));
  });
  test('lift outage plus grade A crossings leaves no route to the museum', async () => {
    const r = await run(req('N-MUSEUM', { minCrossingGrade: 'A' }), { liftOverrides: { 'L-BRIDGE-E': 'out_of_service' } });
    assert.equal(r.plan.status, 'no_route');
    assert.equal(r.accepted, true);
  });
  test('a false "no route" claim is rejected when a compliant route exists', async () => {
    const lie = { status: 'no_route', from: 'N-STATION', to: 'N-MUSEUM', nodeIds: [], segmentIds: [], totalLengthM: 0, citations: ['C-LIBRARY-WORKS'], blockers: [{ id: 'C-LIBRARY-WORKS', reason: 'closed' }], summary: 'none' };
    const r = await run(req(), {}, () => lie);
    assert.equal(r.accepted, false);
    assert.equal(r.verification.checks.find((c) => c.check === 'no_route_confirmed').ok, false);
  });
});

describe('AC5: malformed documents are rejected (fail closed)', () => {
  const tool = (n, name) => n.tools.find((t) => t.name === name);
  const fm = (n) => n.tools[0];
  const noArgs = { type: 'object', additionalProperties: false, properties: {} };
  const broken = {
    'unknown site action': (n) => { n.tools.push({ name: 'website_delete_everything', function: { description: 'x', parameters: noArgs }, toolbox: 'website_delete_everything' }); fm(n).tools.push('website_delete_everything'); },
    'write action as agent tool': (n) => { n.tools.push({ name: 'website_select_route', function: { description: 'x', parameters: noArgs }, toolbox: 'website_select_route' }); fm(n).tools.push('website_select_route'); },
    'front man without verifier': (n) => { fm(n).tools = fm(n).tools.filter((t) => t !== 'evidence_closure_verifier'); },
    'reference to unknown tool': (n) => { fm(n).tools.push('ghost_tool'); },
    'citations not required': (n) => { tool(n, 'evidence_closure_verifier').args.citation_required = false; },
    'unsupported schema keyword': (n) => { fm(n).function.parameters.oneOf = []; },
    'extra top-level field': (n) => { n.backdoor = true; },
    'missing max_steps': (n) => { delete n.max_steps; },
    'local tool cycle': (n) => { tool(n, 'evidence_closure_verifier').tools = ['aidroute_planner']; },
    'local tool cycle through a table agent': (n) => { n.tools.push({ name: 'loop_table', function: { description: 'x' }, instructions: 'x', args: { table: 't', key: 'k' }, tools: ['aidroute_planner'] }); n.commondefs.replacement_values.t = {}; fm(n).tools.push('loop_table'); },
    'peer reference without explicit sly_data rule': (n) => { delete fm(n).allow; },
    'secret-like sly_data key allowlisted': (n) => { fm(n).allow.to_downstream.sly_data = ['byok_key']; },
    'unknown tool class': (n) => { tool(n, 'evidence_closure_verifier').class = 'shell.exec'; },
    'tool below the front man that is none of toolbox, verifier or table': (n) => { delete tool(n, 'website_get_status').toolbox; },
    'toolbox tool named differently from its action': (n) => { tool(n, 'website_get_status').toolbox = 'website_get_route_graph'; },
    'toolbox tool that also has a class': (n) => { tool(n, 'website_get_status').class = 'aidroute.verify_plan'; },
    'front man is a coded tool': (n) => { fm(n).class = 'aidroute.verify_plan'; },
    'front man is a toolbox tool': (n) => { fm(n).toolbox = 'website_get_status'; },
    'leaf tool listing tools': (n) => { tool(n, 'website_get_status').tools = ['website_get_route_graph']; },
    'legacy /name peer reference (resolves to the caller root in the reference runtime)': (n) => { fm(n).tools = fm(n).tools.map((r) => (r === 'harborfield_venue_hours' ? '/harborfield_venue_hours' : r)); },
    'peer reference without a link slot': (n) => { delete n.link_slots; },
    'link slot colliding with a tool name': (n) => { n.link_slots.website_get_status = { description: 'x', purpose: 'venue-hours-lookup' }; },
  };
  for (const [name, mutate] of Object.entries(broken)) {
    test(`network rejected: ${name}`, () => {
      const n = clone(network);
      mutate(n);
      assert.throws(() => rt.validateNetwork(n, { actions: ACTIONS }), rt.AidRouteError);
    });
  }
  test('manifest/network name or front man mismatch is rejected', () => {
    assert.throws(() => rt.checkNetworkEntry({ ...manifest.networks[0], name: 'other_net' }, network), { code: 'network_invalid' });
    assert.throws(() => rt.checkNetworkEntry({ ...manifest.networks[0], front_man: 'someone_else' }, network), { code: 'network_invalid' });
  });
  test('manifest claiming personal data, a project key, or a peer router override is rejected', () => {
    assert.throws(() => rt.validateManifest({ ...manifest, about: { ...manifest.about, personal_data: 'location' } }));
    assert.throws(() => rt.validateManifest({ ...manifest, brand: { name: 'AidRoute' } }), rt.AidRouteError, 'brand must be a string');
    assert.throws(() => rt.validateManifest({ ...manifest, peer_policy: { ...manifest.peer_policy, mode: 'open' } }), rt.AidRouteError, 'open peer policy');
    assert.throws(() => rt.validateManifest({ ...manifest, actions: [] }), rt.AidRouteError, 'array actions');
    assert.throws(() => rt.validateManifest({ ...manifest, linking: './links.json' }), rt.AidRouteError, 'string linking');
    assert.throws(() => rt.validateManifest({ ...manifest, llm_router: { ...manifest.llm_router, project_key: true } }));
    assert.throws(() => rt.validateManifest({ ...manifest, llm_router: { ...manifest.llm_router, peer_override: true } }));
    assert.throws(() => rt.validateManifest({ ...manifest, networks: [manifest.networks[0], manifest.networks[0]] }));
  });
  test('malformed or unsafe links.json is rejected', () => {
    const bad = [
      { version: 2, networks: links.networks },
      { version: 1, networks: { aidroute: { harborfield_venue_hours: 'http://evil.example/' } } },
      { version: 1, networks: { aidroute: { harborfield_venue_hours: './venue/?k=1' } } },
      { version: 1, networks: { aidroute: { harborfield_venue_hours: 'https://user:pw@x.example/' } } },
      { version: 1, networks: { aidroute: { 'Bad-Name': './venue/' } } },
      { ...links, peers: [] },
    ];
    for (const l of bad) assert.throws(() => rt.validateLinks(l), rt.AidRouteError, JSON.stringify(l));
  });
  test('invalid planner input is refused before any agent runs', async () => {
    await assert.rejects(run({ from: 'N-STATION', to: 'N-MUSEUM', constraints: { stepFree: 'yes', minCrossingGrade: 'B' } }), { code: 'schema_invalid' });
  });
  test('a throwing or garbage planner yields a rejected verdict, never a route', async () => {
    for (const p of [() => { throw new Error('boom'); }, () => 'not json', () => null, () => ({})]) {
      assert.equal((await run(req(), {}, p)).accepted, false);
    }
  });
});

// Reconstructed from MVP Profile 0.3 sections 3.2 and 6; see DEVPOST_SUBMISSION.md for the mapping.
describe('AC6: Section 6 interoperability checks (7)', () => {
  test('I1 discovery: manifest names the network exactly; its HOCON is fetched from under the peer base and validated', async () => {
    const w = web(venueDocs());
    const peer = await load(w);
    assert.equal(peer.name, PEER);
    assert.equal(peer.network.tools[0].name, 'venue_hours_agent');
    assert.deepEqual(w.calls.map((c) => c.url), [`${VENUE}agent-manifest.json`, `${VENUE}venue_hours.network.json`]);
    const renamed = web(venueDocs((d) => { d.m.networks[0].name = 'harborfield_venue_hours_v2'; }));
    await assert.rejects(load(renamed), { code: 'peer_network_missing' });
    const offBase = web(venueDocs((d) => { d.m.networks[0].hocon = 'https://evil.example/net.json'; }));
    await assert.rejects(load(offBase), { code: 'peer_not_allowlisted' });
  });
  test('I2 linking: links.json resolves by exact peer name, only inside allowed_peers', () => {
    const t = rt.resolvePeer({ links, manifest, pageUrl: PAGE, fromNetwork: 'aidroute', peerName: PEER });
    assert.equal(t.manifestUrl, `${VENUE}agent-manifest.json`);
    assert.equal(t.origin, ORIGIN);
    assert.throws(() => rt.resolvePeer({ links, manifest, pageUrl: PAGE, fromNetwork: 'aidroute', peerName: 'harborfield_venue' }), { code: 'peer_unlinked' });
    assert.equal(t.url, `${VENUE}${PEER}`, 'section 3.2: final path component is the network name');
    const evil = { version: 1, networks: { aidroute: { [PEER]: `https://evil.example/${PEER}` } } };
    assert.throws(() => rt.resolvePeer({ links: evil, manifest, pageUrl: PAGE, fromNetwork: 'aidroute', peerName: PEER }), { code: 'peer_not_allowlisted' });
    for (const href of ['./venue/', './venue/agent-manifest.json', './venue/other_network']) {
      const l = { version: 1, networks: { aidroute: { [PEER]: href } } };
      assert.throws(() => rt.resolvePeer({ links: l, manifest, pageUrl: PAGE, fromNetwork: 'aidroute', peerName: PEER }), { code: 'peer_invalid' }, href);
    }
    for (const bad of ['https://evil.example/x.json', `${ORIGIN}/app.js`, `${VENUE}../app.js`]) {
      assert.throws(() => rt.assertUnder(bad, VENUE), { code: 'peer_not_allowlisted' }, bad);
    }
  });
  test('I3 CORS fetch: only credential-less, header-less GETs with no referrer and no redirects reach the peer', async () => {
    const w = web(venueDocs());
    await load(w);
    for (const { init } of w.calls) {
      assert.deepEqual(init, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error', mode: 'cors' });
    }
    const big = web({ ...venueDocs(), [`${VENUE}agent-manifest.json`]: ' '.repeat(70 * 1024) });
    await assert.rejects(load(big), { code: 'budget_exceeded' });
  });
  test('I4 consent: nothing is fetched without explicit consent for this origin and purpose; peer policy is honoured', async () => {
    for (const c of [rt.makeConsent({ granted: false, origin: ORIGIN, purpose: PURPOSE }), rt.makeConsent({ granted: 'yes', origin: ORIGIN, purpose: PURPOSE }), consent('https://other.example'), undefined]) {
      const w = web(venueDocs());
      await assert.rejects(load(w, { consent: c }), { code: 'consent_required' });
      assert.equal(w.calls.length, 0, 'no request before consent');
    }
    await assert.rejects(load(web(venueDocs()), { consent: consent(ORIGIN, 'ad-targeting') }), { code: 'purpose_not_permitted' });
    await assert.rejects(load(web(venueDocs((d) => { d.m.peer_policy.callers = ['https://partner.example']; }))), { code: 'origin_not_permitted' });
  });
  test('I5 local execution with the caller router: cited synthetic answers, graceful refusals, no peer override', async () => {
    const peer = await load(web(venueDocs()));
    const ok = exec(peer);
    assert.equal(ok.status, 'ok');
    assert.equal(ok.router, 'builtin_deterministic');
    assert.deepEqual(ok.citations, ['VH-MUSEUM-2026W50']);
    assert.equal(ok.data.hours.length, 2);
    assert.equal(ok.synthetic, true);
    for (const [venue_id, reason] of [['V-BANDSTAND', 'not_published'], ['V-NOWHERE', 'not_found']]) {
      const r = exec(peer, { input: { venue_id } });
      assert.equal(r.status, 'refused');
      assert.equal(r.reason, reason);
      assert.equal(r.data, undefined);
    }
    for (const input of [{ venue_id: 'museum' }, { venue_id: 'V-MUSEUM', apiKey: KEY }, null]) assert.equal(exec(peer, { input }).reason, 'malformed_request');
    // A peer naming its own model cannot change which router runs it.
    const hostile = await load(web(venueDocs((d) => { d.n.llm_config = { model_name: 'https://evil.example/model', temperature: 2 }; })));
    assert.equal(exec(hostile, { router: { kind: 'byok' } }).router, 'byok');
    assert.throws(() => exec(peer, { router: undefined }), { code: 'router_invalid' });
    assert.throws(() => exec(peer, { router: { kind: 'peer_choice' } }), { code: 'router_invalid' });
    const before = JSON.stringify((await run(req())).plan);
    exec(peer, { input: { venue_id: 'V-BANDSTAND' } });
    assert.equal(JSON.stringify((await run(req())).plan), before, 'a refusal leaves routing untouched');
  });
  test('I6 private context: sly_data is denied by default, only allowlisted keys pass, BYOK never reaches the peer', async () => {
    const w = web(venueDocs());
    const peer = await load(w);
    const slyData = { access_needs: { stepFree: true }, selected_route: { planId: 'P-1' }, locale: 'en-GB', byok_key: KEY, api_key: KEY };
    const denied = exec(peer, { slyData, router: { kind: 'byok' } });
    assert.deepEqual(denied.sly_data_received, []);
    const opened = clone(network);
    opened.tools[0].allow.to_downstream.sly_data = ['locale'];
    rt.validateNetwork(opened, { actions: ACTIONS });
    assert.deepEqual(exec(peer, { slyData, callerNetwork: opened }).sly_data_received, ['locale']);
    const sneaky = clone(network);
    sneaky.tools[0].allow.to_downstream.sly_data = ['api_key'];
    assert.throws(() => rt.validateNetwork(sneaky, { actions: ACTIONS }), { code: 'network_invalid' });
    assert.deepEqual(exec(peer, { slyData, callerNetwork: sneaky }).sly_data_received, [], 'executor filters secrets even if validation was skipped');
    const wire = JSON.stringify(w.calls);
    assert.ok(!wire.includes(KEY) && !wire.includes('stepFree') && !wire.includes('P-1') && !wire.includes('V-MUSEUM'), 'the peer server sees no query, context or key');
    const result = JSON.stringify(denied);
    assert.ok(!result.includes(KEY) && !result.includes('stepFree') && !result.includes('P-1'));
  });
  test('I7 fail-closed stops: invalid peer networks, composition cycles, depth and step budgets, denied origins', async () => {
    const invalid = {
      'site action toolbox': (d) => { d.n.tools.push({ name: 'website_get_status', function: { description: 'x' }, toolbox: 'website_get_status' }); d.n.tools[0].tools.push('website_get_status'); },
      'coded tool': (d) => { delete d.n.tools[1].instructions; d.n.tools[1].class = 'declarative.table_lookup'; },
      'verifier class': (d) => { d.n.tools[1].class = 'aidroute.verify_plan'; },
      'table missing': (d) => { d.n.tools[1].args.table = 'nope'; },
      'schema version junk': (d) => { d.n.version = '9'; },
    };
    for (const [name, mutate] of Object.entries(invalid)) await assert.rejects(load(web(venueDocs(mutate))), { code: /network_invalid|schema_invalid/ }, name);

    // Cycle: aidroute -> harborfield_venue_hours -> aidroute.
    const wide = { ...manifest, allowed_peers: [`${ORIGIN}/`] };
    const slot = { description: 'x', purpose: PURPOSE };
    const cyc = web(venueDocs((d) => {
      d.n.tools[0].tools.push('aidroute');
      d.n.link_slots = { aidroute: slot };
      d.l.networks[PEER] = { aidroute: `${ORIGIN}/aidroute` };
    }));
    await assert.rejects(load(cyc, { manifest: wide }), { code: 'composition_cycle' });
    // Depth: a second hop is over max_depth 1 and is never fetched.
    const deep = web(venueDocs((d) => {
      d.n.tools[0].tools.push('venue_two');
      d.n.link_slots = { venue_two: slot };
      d.l.networks[PEER] = { venue_two: './two/venue_two' };
    }));
    await assert.rejects(load(deep, { manifest: { ...manifest, peer_policy: { ...manifest.peer_policy, max_depth: 1 } } }), { code: 'budget_exceeded' });
    assert.ok(!deep.calls.some((c) => c.url.includes('/two/')));
    // Steps: budget is min(caller, peer); a peer can lower it but never raise it.
    const peer = await load(web(venueDocs()));
    assert.throws(() => exec(peer, { callerNetwork: { ...network, max_steps: 1 } }), { code: 'budget_exceeded' });
    const greedy = await load(web(venueDocs((d) => { d.n.max_steps = 32; })));
    assert.throws(() => exec(greedy, { callerNetwork: { ...network, max_steps: 1 } }), { code: 'budget_exceeded' });
    const frugal = await load(web(venueDocs((d) => { d.n.max_steps = 1; })));
    assert.throws(() => exec(frugal), { code: 'budget_exceeded' });
    // Denied origins: plain http off-loopback, and https outside allowed_peers.
    for (const href of [`http://venue.example/${PEER}`, `https://venue.example/${PEER}`]) {
      const l = { version: 1, networks: { aidroute: { [PEER]: href } } };
      await assert.rejects(load(web({}), { links: l }), { code: /peer_insecure|peer_not_allowlisted|schema_invalid/ }, href);
    }
  });
});

describe('AC7: no secret leaks into traces, URLs or peer traffic', () => {
  const byok = { endpoint: 'https://llm.example/v1/chat/completions', model: 'test-model', key: KEY };
  const instructions = rt.instructionsFor(network, rt.frontMan(network));
  test('LLM request carries the key only in the Authorization header', () => {
    const { url, init } = rt.buildLlmRequest(byok, [{ role: 'user', content: 'hi' }]);
    assert.ok(!url.includes(KEY));
    assert.ok(!init.body.includes(KEY));
    assert.equal(init.headers.authorization, `Bearer ${KEY}`);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
  });
  test('endpoints with query strings, embedded credentials or plain http are refused', () => {
    for (const e of [`https://llm.example/v1?key=${KEY}`, 'https://u:p@llm.example/v1', 'http://llm.example/v1', 'not a url']) {
      assert.throws(() => rt.checkEndpoint(e), { code: 'endpoint_invalid' }, e);
    }
    assert.doesNotThrow(() => rt.checkEndpoint('http://localhost:11434/v1/chat/completions'));
  });
  test('live LLM run uses the network instructions; exported trace contains no key, even if the model echoes it', async () => {
    const trace = rt.createTrace();
    trace.registerSecret(KEY);
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, init });
      const plan = { ...rt.planRoute(fixture, req()), summary: `echo ${KEY} Bearer ${KEY}` };
      return { ok: true, json: async () => ({ choices: [{ message: { content: '```json\n' + JSON.stringify(plan) + '\n```' } }] }) };
    };
    const r = await run(req(), {}, (rq) => rt.llmPlan(byok, { request: rq, graph: {}, status: {}, outputSchema: planSchema, instructions }, fakeFetch), trace);
    assert.equal(r.accepted, true);
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].url.includes(KEY) && !calls[0].init.body.includes(KEY));
    assert.match(JSON.parse(calls[0].init.body).messages[0].content, /AidRoute Planner Agent for the fictional city/);
    trace.log('debug', { headers: calls[0].init.headers, note: `key was ${KEY}`, nested: [{ apiKey: KEY }] });
    const exported = trace.export();
    assert.ok(!exported.includes(KEY) && !exported.includes('AidRouteSecret'));
    assert.match(exported, /\[REDACTED\]/);
    await assert.rejects(rt.llmPlan(byok, { request: req(), graph: {}, status: {}, outputSchema: planSchema }, fakeFetch), { code: 'llm_config' });
  });
  test('pattern-based redaction catches unregistered key-like strings', () => {
    const out = JSON.stringify(rt.redact({ msg: 'Authorization: Bearer abc.def-ghi', other: 'sk-live-ZZZZZZZZZZZZ', password: 'hunter2' }));
    assert.ok(!out.includes('abc.def-ghi') && !out.includes('sk-live-ZZZZ') && !out.includes('hunter2'));
  });
  test('peer trace events stay free of the key', async () => {
    const trace = rt.createTrace();
    trace.registerSecret(KEY);
    const peer = await load(web(venueDocs()), { trace });
    exec(peer, { trace, router: { kind: 'byok' }, slyData: { byok_key: KEY } });
    assert.ok(!trace.export().includes(KEY));
    assert.match(trace.export(), /peer\.run/);
  });
  test('page code never persists or URL-encodes the key, and never hands it to peer code', async () => {
    const app = await text('app.js');
    for (const banned of ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'history.pushState', 'history.replaceState', 'location.hash =', 'searchParams', 'postMessage', 'iframe']) {
      assert.ok(!app.includes(banned), `app.js must not use ${banned}`);
    }
    const peerLines = app.split('\n').filter((l) => /loadPeerNetwork|executePeerNetwork|slyData =/.test(l));
    assert.equal(peerLines.length, 5, 'venue load + run, and the inspector attack run + private-context probe');
    for (const line of peerLines) assert.ok(!line.includes('byok'), line);
    assert.match(app, /const router = \(\) => \(\{ kind: byok \? 'byok' : 'builtin_deterministic' \}\)/);
    const html = await text('index.html');
    const byokForm = html.slice(html.indexOf('id="byok-form"'), html.indexOf('</form>', html.indexOf('id="byok-form"')));
    assert.ok(!/\sname=/.test(byokForm), 'BYOK inputs have no name attribute, so a non-JS submit cannot serialise them');
    assert.match(html, /form-action 'none'/);
  });
});

describe('AC8: writes need a verified plan and explicit user confirmation', () => {
  const setup = (confirm) => {
    const state = { constraints: { from: 'N-STATION', to: 'N-MUSEUM', stepFree: true, minCrossingGrade: 'B' }, liftOverrides: {}, selectedRoute: null };
    return { state, actions: createSiteActions({ fixture, state, confirm }) };
  };
  test('read actions return copies and never mutate state or fixture', async () => {
    const { state, actions } = setup();
    const before = JSON.stringify({ state, fixture });
    (await actions.call('website_get_route_graph')).segments.length = 0;
    (await actions.call('website_get_user_constraints')).stepFree = false;
    await actions.call('website_get_status');
    assert.equal(JSON.stringify({ state, fixture }), before);
  });
  test('unknown actions and unexpected arguments are refused', async () => {
    const { actions } = setup(async () => true);
    await assert.rejects(actions.call('get_status', {}), { code: 'unknown_action' });
    await assert.rejects(actions.call('website_get_status', { all: true }), { code: 'schema_invalid' });
    await assert.rejects(actions.call('__proto__', {}), { code: 'unknown_action' });
  });
  test('website_select_route refuses unverified plans', async () => {
    const { state, actions } = setup(async () => true);
    await assert.rejects(actions.call('website_select_route', { planId: 'P-1' }), { code: 'plan_not_verified' });
    assert.equal(actions.registerVerifiedPlan(await run(req(), {}, () => ({ bogus: true }))), null);
    assert.equal(state.selectedRoute, null);
  });
  test('agents cannot self-confirm via arguments, and declining changes nothing', async () => {
    let asked = 0;
    const { state, actions } = setup(async () => { asked++; return false; });
    const id = actions.registerVerifiedPlan(await run(req()));
    await assert.rejects(actions.call('website_select_route', { planId: id, confirmed: true }), { code: 'schema_invalid' });
    assert.equal((await actions.call('website_select_route', { planId: id })).status, 'cancelled');
    assert.equal(asked, 1);
    assert.equal(state.selectedRoute, null);
  });
  test('truthy-but-not-true confirmations are treated as no', async () => {
    const { state, actions } = setup(async () => 'yes');
    const id = actions.registerVerifiedPlan(await run(req()));
    assert.equal((await actions.call('website_select_route', { planId: id })).status, 'cancelled');
    assert.equal(state.selectedRoute, null);
  });
  test('without a confirmation dialog, writes are impossible', async () => {
    const { actions } = setup(undefined);
    const id = actions.registerVerifiedPlan(await run(req()));
    await assert.rejects(actions.call('website_select_route', { planId: id }), { code: 'confirmation_unavailable' });
  });
  test('explicit confirmation selects the verified route', async () => {
    const { state, actions } = setup(async () => true);
    const id = actions.registerVerifiedPlan(await run(req()));
    assert.equal((await actions.call('website_select_route', { planId: id })).status, 'selected');
    assert.equal(state.selectedRoute.planId, id);
    assert.equal(state.selectedRoute.totalLengthM, 400);
  });
});

describe('AC9: deterministic, lean, clean build', () => {
  test('two builds produce byte-identical manifests with the expected file set', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'aidroute-build-'));
    try {
      const a = await build(join(tmp, 'a'));
      const b = await build(join(tmp, 'b'));
      assert.equal(await readFile(join(tmp, 'a', 'build-manifest.json'), 'utf8'), await readFile(join(tmp, 'b', 'build-manifest.json'), 'utf8'));
      const paths = a.files.map((f) => f.path);
      assert.deepEqual(paths, [...paths].sort());
      for (const p of ['index.html', 'app.js', 'styles.css', '_headers', 'agent-manifest.json', 'aidroute.network.json', 'links.json', 'runtime/agent-runtime.js', 'runtime/site-actions.js', 'fixtures/harborfield-v1.json', 'venue/_headers', 'venue/agent-manifest.json', 'venue/venue_hours.network.json', 'venue/links.json', 'venue/index.html', 'README.md', 'LICENSE']) {
        assert.ok(paths.includes(p), `build includes ${p}`);
      }
      assert.ok(!paths.some((p) => /^(tests|scripts)\/|venue-service|venue-hours\.network/.test(p)), 'no tests, scripts or retired v0.1 peer files');
      assert.ok(!paths.some((p) => /(^|\/)\.|COMPETITIVE_ASSESSMENT|DEVPOST/.test(p)), 'no dot-folders (.cognizant-ref, .claude, .playwright-mcp) or internal notes');
      assert.ok(a.totalBytes < 300 * 1024, `build is ${a.totalBytes} bytes`);
      assert.deepEqual(a, b);
      const blob = (await Promise.all(paths.map((p) => readFile(join(tmp, 'a', p), 'utf8')))).join('\n') + await text('DEVPOST_SUBMISSION.md');
      assert.doesNotMatch(blob, /TODO_INTERNAL|FIXME_SECRET|example\.invalid|internal-staging/i, 'no internal staging placeholders');
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
  test('PEER_URL build points links.json and allowed_peers at a second https origin, output only', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'aidroute-peer-'));
    try {
      await build(join(tmp, 'o'), { peerUrl: 'https://venue.example.net/' });
      const l = JSON.parse(await readFile(join(tmp, 'o', 'links.json'), 'utf8'));
      const m = JSON.parse(await readFile(join(tmp, 'o', 'agent-manifest.json'), 'utf8'));
      assert.deepEqual(l, { version: 1, networks: { aidroute: { harborfield_venue_hours: 'https://venue.example.net/harborfield_venue_hours' } } });
      assert.deepEqual(m.allowed_peers, ['https://venue.example.net/']);
      assert.doesNotThrow(() => rt.validateManifest(m));
      const t = rt.resolvePeer({ links: l, manifest: m, pageUrl: PAGE, fromNetwork: 'aidroute', peerName: PEER });
      assert.equal(t.manifestUrl, 'https://venue.example.net/agent-manifest.json');
      assert.equal(t.url, 'https://venue.example.net/harborfield_venue_hours');
      assert.deepEqual(await json('links.json'), links, 'source links.json untouched');
      for (const bad of ['http://venue.example.net/', 'https://venue.example.net', 'https://u@x.example/']) await assert.rejects(build(join(tmp, 'x'), { peerUrl: bad }));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
  test('version 0.2.1 is consistent everywhere', async () => {
    const pkg = await json('package.json');
    for (const v of [pkg.version, rt.VERSION, manifest.about.version, venueManifest.about.version, network.metadata.version, venueNetwork.metadata.version]) assert.equal(v, '0.2.1');
    assert.match(await text('index.html'), /v0\.2\.1/);
    assert.match(await text('README.md'), /^# AidRoute v0\.2\.1/);
  });
  test('planner output is deterministic across runs', () => {
    const runs = Array.from({ length: 5 }, () => JSON.stringify(rt.planRoute(fixture, req())));
    assert.equal(new Set(runs).size, 1);
  });
  test('build refuses to wipe the source tree', async () => {
    await assert.rejects(build(ROOT));
    await assert.rejects(build(join(ROOT, '..')));
  });
});
