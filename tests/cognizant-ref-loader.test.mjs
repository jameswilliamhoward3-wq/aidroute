// AidRoute documents loaded by Cognizant's own nsDeploy reference code in .cognizant-ref/ (MVP Profile 0.3).
// Run: node --test tests/cognizant-ref-loader.test.mjs
// hocon.js and kernel.js are imported as published. kernel.js imports ./model.js and ./generated/*.gen.mjs, which
// were missing from the bundle; they are vendored unmodified from the public nsdeploy repo (see .cognizant-ref/PROVENANCE.md).
// engine.js and runner.js import modules that are not in the bundle, so the few lines of their logic this test relies on
// (manifestAllowsPeer in closed mode, _loadPublishedLinks, websiteToolRefusal for a top site) are restated and cited inline.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHocon } from '../.cognizant-ref/hocon.js';
import { AgentNetwork, validateNetwork, filterConfig, parseExternalAgent, filterSlyData, allowedDownstreamSly, allowedFromDownstreamSly } from '../.cognizant-ref/kernel.js';
import { ActionRegistry } from '../.cognizant-ref/actions.js';
import { registerActions } from '../runtime/site-actions.js';
import { build } from '../scripts/build.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const text = (p) => readFile(join(ROOT, p), 'utf8');
const hocon = async (p) => parseHocon(await text(p)); // every document goes through the reference parser
const PEER = 'harborfield_venue_hours';

const manifest = await hocon('agent-manifest.json');
const venueManifest = await hocon('venue/agent-manifest.json');
const pizza = await hocon('.cognizant-ref/pizza_agent-manifest.json');
const links = await hocon('links.json');
const fixture = JSON.parse(await text('fixtures/harborfield-v1.json'));

// engine.js _compile: parse, merge links.json networks[name] into config.links, build AgentNetwork, validate.
async function compile(m, linksDoc) {
  const entry = m.networks[0];
  const config = await hocon(join(entry.name === PEER ? 'venue' : '.', entry.hocon));
  config.links = { ...(config.links || {}), ...(linksDoc?.networks?.[entry.name] || {}) };
  const network = new AgentNetwork(config, entry.name);
  return { entry, network, validation: validateNetwork(network) };
}
// engine.js manifestAllowsPeer, closed mode: the target's origin must be one of allowed_peers' origins.
const normOrigin = (u) => { try { return new URL(u).origin; } catch { return String(u || ''); } };
const allowsPeer = (target, m) => m.peer_policy?.mode !== 'open' && (m.allowed_peers || []).map(normOrigin).includes(normOrigin(target));

describe('reference hocon.js parses every published AidRoute document', () => {
  test('parseHocon output equals JSON.parse for manifests, networks and links', async () => {
    for (const p of ['agent-manifest.json', 'aidroute.network.json', 'links.json', 'venue/agent-manifest.json', 'venue/venue_hours.network.json', 'venue/links.json']) {
      assert.deepEqual(await hocon(p), JSON.parse(await text(p)), p);
    }
  });
});

describe('reference kernel.js: AgentNetwork + validateNetwork', () => {
  test('primary network: no errors, front man matches, every tool classifies as intended', async () => {
    const { entry, network, validation } = await compile(manifest, links);
    assert.deepEqual(validation.errors, []);
    assert.equal(network.findFrontMan(), entry.front_man);
    const kinds = Object.fromEntries(network.getAgentSpec(entry.front_man).tools.map((r) => [r, network.classifyTool(r).kind]));
    assert.deepEqual(kinds, {
      website_get_route_graph: 'toolbox', // a site action: the runner reads it from the page's action registry
      website_get_status: 'toolbox',
      website_get_user_constraints: 'toolbox',
      evidence_closure_verifier: 'coded', // AidRoute's deterministic verifier class; see README "Known limits"
      [PEER]: 'link', // a link slot bound by links.json, not a same-origin "/name" path
    });
    assert.deepEqual(validation.externals, [], 'no hard-coded remote URL in the network');
  });
  test('venue peer: no errors, data-only (no coded tools), table text resolved by the reference filter chain', async () => {
    const { entry, network, validation } = await compile(venueManifest, await hocon('venue/links.json'));
    assert.deepEqual(validation.errors, []);
    assert.equal(network.findFrontMan(), entry.front_man);
    for (const a of network.config.tools) assert.notEqual(network.classifyTool(a.name).kind, 'coded', `${a.name} must not need a coded-tool bundle`);
    const table = network.getAgentSpec('venue_hours_table');
    assert.doesNotMatch(table.instructions, /\{published_hours\}/);
    const raw = JSON.parse(await text('venue/venue_hours.network.json'));
    assert.ok(table.instructions.includes(JSON.stringify(raw.commondefs.replacement_values.venue_hours)), 'an LLM runtime sees the same published rows the deterministic runtime looks up');
    assert.equal(venueManifest.coded_tools, undefined);
  });
  test('no model name is pushed down onto any agent (the caller router chooses the model)', async () => {
    for (const [m, l] of [[manifest, links], [venueManifest, null]]) {
      const { network } = await compile(m, l);
      for (const a of network.config.tools) assert.ok(!a.llm_config?.model_name, `${a.name} carries no model_name`);
    }
  });
  test('sly_data: the reference filter forwards nothing downstream and accepts nothing back', async () => {
    const { network } = await compile(manifest, links);
    const fm = network.getAgentSpec(network.findFrontMan());
    const sly = { access_needs: { stepFree: true }, selected_route: { planId: 'P-1' }, api_key: 'sk-x' };
    assert.deepEqual(filterSlyData(sly, allowedDownstreamSly(fm)), {});
    assert.deepEqual(filterSlyData(sly, allowedFromDownstreamSly(fm)), {});
  });
  test('the v0.2.0 "/harborfield_venue_hours" form would have resolved to the caller root (regression guard)', () => {
    const legacy = parseExternalAgent('/harborfield_venue_hours', 'https://aidroute.example');
    assert.equal(legacy.url, 'https://aidroute.example/harborfield_venue_hours', 'the reference reads the caller root manifest, which has no such network');
    assert.ok(!JSON.parse(JSON.stringify(manifest)).networks.some((n) => n.name === PEER));
  });
  test('a broken network is rejected by the reference validator', async () => {
    const config = await hocon('aidroute.network.json');
    config.tools[0].tools.push('ghost_tool');
    delete config.link_slots;
    const errors = validateNetwork(new AgentNetwork(config, 'aidroute')).errors;
    assert.ok(errors.some((e) => e.includes("missing tool 'ghost_tool'")), errors.join('; '));
    assert.ok(errors.some((e) => e.includes(`missing tool '${PEER}'`)), 'a peer reference needs a link slot');
  });
});

describe('reference manifest and link conventions', () => {
  test('manifests use the reference field shapes (pizza_agent-manifest.json)', () => {
    for (const m of [manifest, venueManifest]) {
      assert.equal(typeof m.brand, 'string');
      assert.equal(m.linking.protocol, pizza.linking.protocol);
      assert.equal(m.deployment.mode, pizza.deployment.mode);
      assert.equal(m.peer_policy.mode, pizza.peer_policy.mode);
      for (const n of m.networks) for (const k of ['name', 'front_man', 'hocon']) assert.equal(typeof n[k], 'string', k);
      for (const e of m.linking.exports) assert.ok(m.networks.some((n) => n.name === e.network && n.front_man === e.front_man));
      const extra = Object.keys(m).filter((k) => !(k in pizza));
      assert.deepEqual(extra, ['about'], 'only one AidRoute-specific top-level key');
    }
    assert.equal(manifest.actions.version, pizza.actions.version);
  });
  test('PEER_URL build: link URL ends in the network name, its folder holds the venue manifest, and allowed_peers admits it', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'aidroute-ref-'));
    try {
      await build(join(tmp, 'o'), { peerUrl: 'https://venue.example.net/' });
      const builtLinks = parseHocon(await readFile(join(tmp, 'o', 'links.json'), 'utf8'));
      const builtManifest = parseHocon(await readFile(join(tmp, 'o', 'agent-manifest.json'), 'utf8'));
      const { network } = await compile(builtManifest, builtLinks);
      const target = network.getLink(PEER);
      const url = new URL(target); // engine.js resolveLink: a stored link must be an absolute http(s) URL
      assert.equal(url.protocol, 'https:');
      assert.equal(url.pathname.split('/').pop(), PEER, 'section 3.2: final path component is the network name');
      assert.equal(new URL('./agent-manifest.json', url).href, 'https://venue.example.net/agent-manifest.json');
      assert.ok(venueManifest.networks.some((n) => n.name === PEER), 'exact-name match, never networks[0] fallback');
      assert.ok(allowsPeer(target, builtManifest), 'closed peer policy admits the venue origin');
      assert.ok(!allowsPeer('https://evil.example/harborfield_venue_hours', builtManifest), 'and nothing else');
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
  test('co-hosted source links are relative: this runtime resolves them; the reference loader needs the PEER_URL build', async () => {
    const { network } = await compile(manifest, links);
    assert.equal(network.getLink(PEER), './venue/harborfield_venue_hours');
    assert.throws(() => new URL(network.getLink(PEER)), TypeError, 'documented in README Known limits');
  });
});

describe('reference actions.js: site-actions.js registers through the nsDeploy actions protocol v1', () => {
  test('registerActions registers exactly the manifest agentTools as local-only reads that run', async () => {
    const registry = new ActionRegistry();
    const scope = { base: 'https://aidroute.example', network: 'aidroute' };
    await registerActions({ register: (d) => registry.register(scope, d) }, { fixture });
    const catalog = registry.catalog(scope);
    assert.deepEqual(catalog.map((a) => a.name), manifest.actions.agentTools);
    for (const a of catalog) {
      assert.equal(a.effect, 'read');
      assert.equal(a.availability, 'local-only'); // runner.js websiteToolRefusal: a top site gets local-only actions listed in agentTools
    }
    const plan = registry.prepare({ kind: 'action', action: catalog[0].ref, arguments: {} });
    const receipts = await registry.execute(plan, async () => true, 'inv-1');
    assert.equal(receipts[0].status, 'succeeded');
    assert.equal(receipts[0].result.fixtureId, fixture.fixtureId);
    assert.throws(() => registry.prepare({ kind: 'action', action: catalog[0].ref, arguments: { extra: 1 } }), /Unexpected/);
  });
});
