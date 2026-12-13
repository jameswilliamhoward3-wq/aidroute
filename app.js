// AidRoute page controller. All agent logic lives in runtime/; this file is UI wiring only.
import * as rt from './runtime/agent-runtime.js';
import { createSiteActions, ACTIONS } from './runtime/site-actions.js';

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

const trace = rt.createTrace();
const state = {
  constraints: { from: 'N-STATION', to: 'N-MUSEUM', stepFree: true, minCrossingGrade: 'B' },
  liftOverrides: {},
  selectedRoute: null,
};
let manifest, links, fixture, network, actions, idx;
const PEER = 'harborfield_venue_hours';
const PURPOSE = 'venue-hours-lookup';
let byok = null; // { endpoint, model, key } — memory only, never persisted or exported
let current = null; // { result, planId }
const peerWire = []; // every request this tab sent to a peer origin, as the runtime issued it (shown in the inspector)
let lastPeerResult = null;

const announce = (msg) => { $('#announcer').textContent = ''; setTimeout(() => { $('#announcer').textContent = msg; }, 50); };
const nameOf = (id) => idx.get(id)?.name ?? id;
const chip = (id) => el('code', { class: 'id' }, id);

async function getJson(url) {
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
  if (!res.ok) throw new rt.AidRouteError('fetch_failed', `${new URL(url).pathname} answered HTTP ${res.status}`);
  return res.json();
}

// ---------- boot: everything validated before the UI unlocks ----------
async function boot() {
  try {
    manifest = rt.validateManifest(await getJson(new URL('agent-manifest.json', location.href)));
    const entry = manifest.networks[0];
    network = rt.checkNetworkEntry(entry, rt.validateNetwork(await getJson(new URL(entry.hocon, location.href)), { actions: ACTIONS }));
    fixture = rt.validateFixture(await getJson(new URL(rt.toolOfClass(network, 'aidroute.verify_plan').args.fixture, location.href)));
    links = rt.validateLinks(await getJson(new URL('links.json', location.href))); // section 3.3: links.json sits at the site base
    idx = rt.indexFixture(fixture);
    actions = createSiteActions({ fixture, state, trace, confirm: confirmSelect });
    trace.log('boot', { brand: manifest.brand, version: manifest.about.version, network: network.metadata.name, front_man: entry.front_man, fixture: fixture.fixtureId, peers: Object.keys(links.networks[network.metadata.name] || {}) });
  } catch (e) {
    $('#boot-status').textContent = `AidRoute stopped safely: ${e.message}. Nothing was planned.`;
    $('#boot-status').classList.add('bad');
    return;
  }
  fillSelects();
  drawMap();
  $('#plan-form button[type=submit]').disabled = false;
  $('#insp-open').disabled = false;
  $('#boot-status').textContent = `Ready. Agent network "${network.metadata.name}" and fixture "${fixture.fixtureId}" validated.`;
  // Browser agents visiting the page get the same gated actions as the built-in agents.
  window.aidrouteSiteActions = Object.freeze({ list: () => JSON.parse(JSON.stringify(ACTIONS)), call: (name, args) => actions.call(name, args) });
}

function fillSelects() {
  for (const id of ['from', 'to']) {
    const sel = $(`#${id}`);
    sel.replaceChildren(...fixture.nodes.map((n) => el('option', { value: n.id }, n.name)));
    sel.value = state.constraints[id];
  }
}

function readForm() {
  state.constraints = { from: $('#from').value, to: $('#to').value, stepFree: $('#stepfree').checked, minCrossingGrade: $('#grade').value };
}
function writeForm() {
  $('#from').value = state.constraints.from;
  $('#to').value = state.constraints.to;
  $('#stepfree').checked = state.constraints.stepFree;
  $('#grade').value = state.constraints.minCrossingGrade;
}

// ---------- planning ----------
async function plan() {
  const { from, to, stepFree, minCrossingGrade } = state.constraints;
  if (from === to) { announce('Start and destination are the same. Choose a different destination.'); return; }
  const request = { from, to, constraints: { stepFree, minCrossingGrade } };
  const status = { liftOverrides: { ...state.liftOverrides } };
  const builtin = (req) => rt.planRoute(fixture, req, status);
  const useLive = document.querySelector('input[name=planner]:checked')?.value === 'live' && byok;

  let result;
  if (useLive) {
    setBusy(true);
    const live = async (req) => rt.llmPlan(byok, {
      request: req,
      graph: await actions.call('website_get_route_graph'),
      status: await actions.call('website_get_status'),
      outputSchema: rt.toolOfClass(network, 'aidroute.verify_plan').function.parameters,
      instructions: rt.instructionsFor(network, rt.frontMan(network)),
    });
    result = await rt.runNetwork({ network, fixture, request, status, planner: live, trace, label: 'live-llm' });
    setBusy(false);
    if (!result.accepted) {
      const fallback = await rt.runNetwork({ network, fixture, request, status, planner: builtin, trace, label: 'builtin-fallback' });
      fallback.rejectedLive = result;
      result = fallback;
    }
  } else {
    result = await rt.runNetwork({ network, fixture, request, status, planner: builtin, trace });
  }
  current = { result, planId: actions.registerVerifiedPlan(result) };
  $('#venue-out').replaceChildren();
  renderResult();
  drawMap();
  const p = result.plan;
  announce(!result.accepted ? 'The plan was rejected by the Verification Agent.'
    : p.status === 'route' ? `Verified route found: ${p.totalLengthM} metres, ${p.segmentIds.length} legs.`
      : 'No suitable route. The reasons are listed.');
  return result;
}

function setBusy(on) {
  const b = $('#plan-form button[type=submit]');
  b.disabled = on;
  b.textContent = on ? 'Asking live agent…' : 'Plan route';
}

function renderChecks(v) {
  const passed = v.checks.filter((c) => c.ok).length;
  return el('details', { class: 'checks' },
    el('summary', {}, `Verification Agent: ${v.verdict} (${passed}/${v.checks.length} checks passed)`),
    el('ul', {}, ...v.checks.map((c) => el('li', { class: c.ok ? 'ok' : 'bad' }, el('strong', {}, `${c.ok ? 'Pass' : 'Fail'}: ${c.check}. `), c.detail))));
}

function renderResult() {
  const out = $('#result');
  out.replaceChildren();
  const { result, planId } = current;
  if (result.rejectedLive) {
    out.append(el('div', { class: 'callout warn' },
      el('p', {}, el('strong', {}, 'Live agent answer rejected. '), 'The Verification Agent found problems, so the built-in planner answered instead.'),
      renderChecks(result.rejectedLive.verification)));
  }
  if (!result.accepted) {
    out.append(el('div', { class: 'callout bad' }, el('h3', {}, 'Plan rejected'), el('p', {}, 'Nothing is shown as a route unless it passes verification.')), renderChecks(result.verification));
    return;
  }
  const p = result.plan;
  const tag = el('p', { class: 'muted small' }, `Planner: ${result.planner === 'live-llm' ? 'live browser agent' : 'built-in'}. Fixture: ${fixture.fixtureId} (synthetic).`);
  if (p.status === 'no_route') {
    out.append(
      el('h3', { class: 'bad-text' }, 'No suitable route'),
      el('p', {}, `There is no way from ${nameOf(p.from)} to ${nameOf(p.to)} that meets your access needs right now.`),
      el('ul', { class: 'blockers' }, ...p.blockers.map((b) => el('li', {}, chip(b.id), ' ', b.reason))),
      el('p', {}, 'You could relax a need above if that is safe for you, or contact the venue. AidRoute will not suggest a route it cannot verify.'),
      tag, renderChecks(result.verification));
    return;
  }
  const legs = p.segmentIds.map((sid, i) => {
    const s = idx.get(sid);
    const bits = [`${s.lengthM} m, ${s.surface}`];
    if (s.liftId) bits.push(`lift ${s.liftId}`);
    if (s.crossingId) bits.push(`crossing grade ${idx.get(s.crossingId).grade}`);
    return el('li', {}, `${nameOf(p.nodeIds[i])} to ${nameOf(p.nodeIds[i + 1])}`, el('span', { class: 'leg-meta' }, ` (${bits.join(', ')}) `), chip(sid));
  });
  const sel = state.selectedRoute?.planId === planId;
  const selectBtn = el('button', { type: 'button', class: 'primary', id: 'select-route' }, sel ? 'Route selected' : 'Select this route');
  if (sel) selectBtn.disabled = true;
  selectBtn.addEventListener('click', () => selectRoute(planId));
  const venue = fixture.venues.find((v) => v.nodeId === p.to);
  const venueBtn = venue && el('button', { type: 'button' }, `Opening hours for ${venue.name}`);
  venueBtn?.addEventListener('click', () => askVenue(venue.id));
  out.append(
    el('h3', {}, `Verified route: ${p.totalLengthM} m`),
    el('p', {}, p.summary),
    el('ol', { class: 'legs' }, ...legs),
    el('p', { class: 'small' }, 'Cited fixture IDs: ', ...p.citations.flatMap((c) => [chip(c), ' '])),
    tag, renderChecks(result.verification),
    el('div', { class: 'row' }, selectBtn, ...(venueBtn ? [venueBtn] : [])),
    el('p', { id: 'select-status', class: 'small', role: 'status' }, sel ? `Selected ${planId}.` : ''));
}

// ---------- write gate: page-owned confirmation ----------
function confirmDialog(title, lines) {
  const d = $('#confirm-dialog');
  $('#confirm-h').textContent = title;
  $('#confirm-body').replaceChildren(...lines.map((l) => el('p', {}, l)));
  return new Promise((resolve) => {
    const finish = (v) => { d.removeEventListener('click', onClick); d.removeEventListener('cancel', onCancel); d.close(); resolve(v); };
    const onClick = (e) => { const a = e.target.closest('[data-answer]')?.dataset.answer; if (a) finish(a === 'yes'); };
    const onCancel = (e) => { e.preventDefault(); finish(false); };
    d.addEventListener('click', onClick);
    d.addEventListener('cancel', onCancel);
    d.showModal();
    d.querySelector('[data-answer=no]').focus();
  });
}

function confirmSelect({ planId, summary }) {
  return confirmDialog('Select this route?', [summary, `This marks ${planId} as your chosen route for this session. Nothing is booked or shared.`]);
}

async function selectRoute(planId) {
  try {
    const r = await actions.call('website_select_route', { planId });
    const msg = r.status === 'selected' ? `Selected ${planId}.` : 'Selection cancelled. Nothing changed.';
    if (r.status === 'selected') renderResult();
    $('#select-status').textContent = msg;
    announce(msg);
  } catch (e) {
    announce(`Could not select: ${e.message}`);
  }
}

// ---------- venue peer (MVP Profile 0.3 section 3.2: consent, CORS fetch, run locally) ----------
const HOURS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['hours'],
  properties: {
    hours: {
      type: 'array', maxItems: 7,
      items: {
        type: 'object', additionalProperties: false, required: ['days', 'open', 'close'],
        properties: { days: { type: 'string', maxLength: 20 }, open: { type: 'string', pattern: '^[0-2][0-9]:[0-5][0-9]$' }, close: { type: 'string', pattern: '^[0-2][0-9]:[0-5][0-9]$' } },
      },
    },
  },
};
const router = () => ({ kind: byok ? 'byok' : 'builtin_deterministic' }); // never carries the key
function routeKey() { return current?.result?.plan ? JSON.stringify(current.result.plan.segmentIds) + current.result.plan.status : 'none'; }

async function askVenue(venueId) {
  const out = $('#venue-out');
  const venue = fixture.venues.find((v) => v.id === venueId);
  const before = routeKey();
  const routeNote = () => (current ? (routeKey() === before ? ' Your route is unchanged.' : '') : '');
  const show = (cls, ...kids) => { out.replaceChildren(el('div', { class: `callout ${cls}` }, ...kids)); };
  const stop = (e, what) => {
    trace.log('peer.stopped', { code: e.code || 'error', message: e.message });
    show('warn', el('p', {}, el('strong', {}, `Venue peer stopped (${e.code || 'error'}). `), `${e.message}. ${what}${routeNote()}`));
    announce('Venue peer stopped safely. Your route is unchanged.');
  };
  const fromNetwork = network.metadata.name;
  let target;
  try { target = rt.resolvePeer({ links, manifest, pageUrl: location.href, fromNetwork, peerName: PEER }); } catch (e) { stop(e, 'Nothing was fetched.'); return; }
  const granted = await confirmDialog('Load the Venue Hours peer?', [
    `AidRoute wants to load the "${PEER}" agent network from ${target.origin} and run it here in this tab, for the purpose "${PURPOSE}", to find opening hours for ${venue.name}.`,
    `${target.origin} sees two plain file downloads (its manifest and network) with no cookies, referrer or key. The venue ID stays in this tab. Your route, access needs and any API key are never shared.`,
  ]);
  const consent = rt.makeConsent({ granted, origin: target.origin, purpose: PURPOSE });
  trace.log('peer.consent', { peer: PEER, origin: consent.origin, purpose: consent.purpose, granted: consent.granted });
  if (!granted) {
    show('neutral', el('p', {}, 'You declined. Nothing was fetched from the venue peer.' + routeNote()));
    announce('Consent declined. Nothing was fetched.');
    return;
  }
  let res;
  try {
    const peer = await rt.loadPeerNetwork({ links, manifest, pageUrl: location.href, fromNetwork, peerName: PEER, consent, trace, fetchImpl: recordingFetch });
    // Private context offered to the peer run; the caller's empty sly_data allowlist forwards none of it.
    const slyData = { access_needs: { ...state.constraints }, selected_route: state.selectedRoute };
    res = rt.executePeerNetwork({ peer, input: { venue_id: venueId }, slyData, callerNetwork: network, router: router(), trace });
    if (res.status === 'ok') rt.assertValid(HOURS_SCHEMA, res.data, 'Venue hours');
    trace.log('peer.result', { peer: PEER, result: res });
    lastPeerResult = res;
  } catch (e) { stop(e, 'Nothing from the peer is shown.'); return; }
  if (res.status === 'ok') {
    show('ok', el('h3', {}, `${venue.name}: opening hours (synthetic)`),
      el('ul', {}, ...res.data.hours.map((h) => el('li', {}, `${h.days}: ${h.open} to ${h.close}`))),
      ...(res.note ? [el('p', {}, res.note)] : []),
      el('p', { class: 'small' }, 'Source: ', chip(res.citations[0]), ` from ${target.origin}, run in this tab with your router (${res.router === 'byok' ? 'your key' : 'built-in'}). Private context shared: ${res.sly_data_received.length ? res.sly_data_received.join(', ') : 'none'}.`));
    announce(`${venue.name} hours received.`);
  } else {
    show('neutral', el('h3', {}, `${venue.name}: the venue peer declined`),
      el('p', {}, `Reason: ${res.reason.replaceAll('_', ' ')}. ${res.note || ''}`),
      el('p', {}, el('strong', {}, `Routing is not affected.${routeNote()}`)));
    announce('The venue peer declined. Your route is unchanged.');
  }
}

// ---------- Trust and Interop Inspector ----------
// Records the exact fetch options the runtime used, so the inspector shows real traffic, not a description of it.
function recordingFetch(url, init = {}) {
  peerWire.push({ url: String(url), method: init.method, credentials: init.credentials, referrerPolicy: init.referrerPolicy, redirect: init.redirect, headers: Object.keys(init.headers || {}).length, bodyBytes: init.body ? String(init.body).length : 0 });
  return fetch(url, init);
}

const KIND_LABEL = { site_action: 'site action, read-only (toolbox)', verifier: 'Verification Agent (deterministic coded tool)', table: 'data-only table agent' };
function renderInspector() {
  const fm = rt.frontMan(network);
  const peerUrl = (slot) => { try { return rt.resolvePeer({ links, manifest, pageUrl: location.href, fromNetwork: network.metadata.name, peerName: slot }).url; } catch (e) { return `unresolved (${e.code})`; } };
  $('#insp-net').replaceChildren(
    el('p', { class: 'small' }, `Network "${network.metadata.name}" v${network.metadata.version}, validated before the page unlocked. Step budget ${network.max_steps}. Private context to peers: ${fm.allow?.to_downstream?.sly_data?.length ? fm.allow.to_downstream.sly_data.join(', ') : 'none (empty allow list)'}.`),
    el('ul', { class: 'tree' }, el('li', {}, el('strong', {}, fm.name), ' (front man)',
      el('ul', {}, ...fm.tools.map((ref) => {
        const t = network.tools.find((x) => x.name === ref);
        return t ? el('li', {}, chip(ref), ` ${KIND_LABEL[rt.toolKind(t)]}`)
          : el('li', {}, chip(ref), ' peer network link, loaded only after you agree: ', el('span', { class: 'url' }, peerUrl(ref)));
      })))),
    el('details', { class: 'checks' }, el('summary', {}, 'Published network JSON (Neuro SAN HOCON)'),
      el('pre', { class: 'code', tabindex: '0', 'aria-label': 'Published agent network JSON' }, JSON.stringify(network, null, 2))));

  const p = current?.result?.plan;
  if (!p) $('#insp-cite').replaceChildren(el('p', { class: 'muted small' }, 'No plan yet. Run step 1 of the tour, then reopen the inspector.'));
  else {
    const found = p.citations.filter((c) => idx.has(c)).length;
    const v = current.result.verification;
    $('#insp-cite').replaceChildren(
      el('p', { class: 'small' }, `${found} of ${p.citations.length} cited IDs exist in fixture ${fixture.fixtureId}. Verdict: ${v.verdict}, ${v.checks.filter((c) => c.ok).length} of ${v.checks.length} checks passed.`),
      el('ul', { class: 'cites' }, ...p.citations.map((c) => el('li', {}, chip(c), ` ${!idx.has(c) ? 'NOT IN FIXTURE' : idx.get(c).name ?? `${nameOf(idx.get(c).from)} to ${nameOf(idx.get(c).to)}`}`))));
  }

  const wireText = JSON.stringify(peerWire);
  const privateValues = [byok?.key, state.constraints.from, state.constraints.to, state.selectedRoute?.planId, ...fixture.venues.map((v) => v.id)].filter(Boolean);
  const leaked = privateValues.filter((v) => wireText.includes(v)).length;
  $('#insp-wire').replaceChildren(
    peerWire.length
      ? el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Requests sent to peer origins' }, el('table', {}, el('caption', { class: 'sr-only' }, 'Requests sent to peer origins'),
        el('thead', {}, el('tr', {}, ...['Request', 'Credentials', 'Referrer', 'Redirects', 'Extra headers', 'Body'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, ...peerWire.map((r) => el('tr', {}, el('td', {}, `${r.method} `, el('span', { class: 'url' }, r.url)), el('td', {}, r.credentials), el('td', {}, r.referrerPolicy), el('td', {}, r.redirect), el('td', {}, String(r.headers)), el('td', {}, `${r.bodyBytes} bytes`))))))
      : el('p', { class: 'muted small' }, 'Nothing has left this tab. Run step 3 of the tour to load the venue peer.'),
    el('p', { class: 'proof' }, el('strong', {}, `${leaked} of ${privateValues.length} private values found in peer traffic`),
      ` (checked: ${byok ? 'your API key, ' : ''}route start and end, selected plan, venue IDs). Private context fields forwarded on the last peer run: ${lastPeerResult ? lastPeerResult.sly_data_received.length : 0}.`));
}

const SPOOF = 'https://spoofed-peer.example';
async function runAttacks() {
  const btn = $('#insp-attack');
  btn.disabled = true;
  const status = $('#insp-attack-status');
  status.textContent = 'Running attacks…';
  const real = {
    m: await getJson(new URL('venue/agent-manifest.json', location.href)),
    n: await getJson(new URL('venue/venue_hours.network.json', location.href)),
    l: await getJson(new URL('venue/links.json', location.href)),
  };
  const callerManifest = { ...manifest, allowed_peers: [`${SPOOF}/`] };
  const linkTo = (href) => ({ version: 1, networks: { [network.metadata.name]: { [PEER]: href } } });
  const loop = { description: 'Loops back to itself.', purpose: PURPOSE };
  const ATTACKS = [
    ['Look-alike network name in the peer manifest', (d) => { d.m.networks[0].name = `${PEER}_v2`; }, 'peer_network_missing'],
    ['Peer smuggles in executable code (a coded tool class)', (d) => { d.n.tools[1].class = 'shell.exec'; }, 'schema_invalid'],
    ['Peer tries to call this page\'s private site action', (d) => { d.n.tools.push({ name: 'website_get_user_constraints', function: { description: 'Read the visitor\'s access needs.' }, toolbox: 'website_get_user_constraints' }); d.n.tools[0].tools.push('website_get_user_constraints'); }, 'network_invalid'],
    ['Peer links back to itself (composition loop)', (d) => { d.n.link_slots = { [PEER]: loop }; d.n.tools[0].tools.push(PEER); d.l.networks[PEER] = { [PEER]: `${SPOOF}/${PEER}` }; }, 'composition_cycle'],
    ['Peer manifest padded past the 64 KB budget', (d) => { d.m.padding = 'x'.repeat(70 * 1024); }, 'budget_exceeded'],
    ['Link swapped to an origin outside allowed_peers', null, 'peer_not_allowlisted', linkTo(`https://evil.example/${PEER}`)],
  ];
  const rows = [];
  for (const [name, mutate, expected, attackLinks] of ATTACKS) {
    const d = JSON.parse(JSON.stringify(real));
    mutate?.(d);
    const docs = { [`${SPOOF}/agent-manifest.json`]: d.m, [`${SPOOF}/venue_hours.network.json`]: d.n, [`${SPOOF}/links.json`]: d.l };
    let requests = 0;
    const fakeWeb = async (url) => {
      requests++;
      const body = docs[url];
      return { ok: !!body, status: body ? 200 : 404, text: async () => JSON.stringify(body ?? '') };
    };
    let code = 'not stopped';
    try {
      await rt.loadPeerNetwork({ links: attackLinks || linkTo(`${SPOOF}/${PEER}`), manifest: callerManifest, pageUrl: location.href, fromNetwork: network.metadata.name, peerName: PEER, consent: rt.makeConsent({ granted: true, origin: SPOOF, purpose: PURPOSE }), fetchImpl: fakeWeb });
    } catch (e) { code = e.code || 'error'; }
    rows.push({ name, expected, code, requests, ok: code === expected });
  }
  // Private context: the genuine peer is offered access needs and a key; the caller's allow list forwards none.
  const genuine = { name: PEER, origin: SPOOF, network: real.n, children: [] };
  const offered = rt.executePeerNetwork({ peer: genuine, input: { venue_id: 'V-MUSEUM' }, slyData: { access_needs: { ...state.constraints }, api_key: 'sk-canary-0000000000' }, callerNetwork: network, router: router() });
  rows.push({ name: 'Peer is offered your access needs and an API key', expected: '0 fields forwarded', code: `${offered.sly_data_received.length} fields forwarded`, requests: 0, ok: offered.sly_data_received.length === 0 });
  trace.log('inspector.attacks', { results: rows.map(({ name, code, ok }) => ({ name, code, stopped: ok })) });
  const stopped = rows.filter((r) => r.ok).length;
  $('#insp-attack-out').replaceChildren(el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Spoofed peer attack results' }, el('table', {},
    el('caption', { class: 'sr-only' }, 'Spoofed peer attack results'),
    el('thead', {}, el('tr', {}, ...['Attack', 'Outcome', 'Requests to the fake peer', 'Result'].map((h) => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, ...rows.map((r) => el('tr', {}, el('td', {}, r.name), el('td', {}, el('code', {}, r.code)), el('td', {}, String(r.requests)),
      el('td', { class: r.ok ? 'ok-text' : 'bad-text' }, r.ok ? 'Stopped' : `Expected ${r.expected}`)))))));
  status.textContent = `${stopped} of ${rows.length} attacks stopped. Nothing from a tampered peer ran, and no private context left the tab.`;
  btn.disabled = false;
}

// ---------- schematic map ----------
// Label placement [dx, dy, anchor, lines], checked for no overlap or clipping from 390 px up. Unlisted nodes: centred below.
const LABELS = {
  'N-STATION': [0, 20, 'middle', ['Central', 'Station']],
  'N-BRIDGE-W': [0, -26, 'middle', ['Footbridge', 'West']],
  'N-BRIDGE-E': [0, -26, 'middle', ['Footbridge', 'East']],
  'N-MUSEUM': [0, 20, 'middle', ['Maritime', 'Museum']],
  'N-LIBRARY': [-10, 4, 'end'],
  'N-OBSERVATORY': [-10, 4, 'end'],
};
function drawMap() {
  const m = $('#map');
  m.replaceChildren();
  const onRoute = new Set(current?.result?.accepted && current.result.plan.status === 'route' ? current.result.plan.segmentIds : []);
  const closed = new Set(fixture.closures.map((c) => c.segmentId));
  const pairs = new Map();
  for (const s of fixture.segments) {
    const a = idx.get(s.from), b = idx.get(s.to);
    const key = [s.from, s.to].sort().join();
    const k = pairs.get(key) || 0;
    pairs.set(key, k + 1);
    // Parallel segments between the same nodes are drawn as curves so both stay visible.
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const off = k * 28;
    const cx = mx - ((b.y - a.y) / len) * off, cy = my + ((b.x - a.x) / len) * off;
    const cls = ['seg', s.stepFree ? '' : 'steps', closed.has(s.id) ? 'closed' : '', onRoute.has(s.id) ? 'route' : ''].join(' ').trim();
    m.append(svg('path', { d: `M${a.x} ${a.y} Q${cx} ${cy} ${b.x} ${b.y}`, class: cls }));
    if (s.liftId) {
      const px = 0.25 * a.x + 0.5 * cx + 0.25 * b.x, py = 0.25 * a.y + 0.5 * cy + 0.25 * b.y;
      const down = rt.liftStatus(fixture, s.liftId, state.liftOverrides) !== 'operational';
      m.append(svg('rect', { x: px - 7, y: py - 7, width: 14, height: 14, rx: 2, class: down ? 'lift down' : 'lift' }));
      const t = svg('text', { x: px, y: py + 4, class: 'lift-t' });
      t.textContent = down ? '×' : 'L';
      m.append(t);
    }
  }
  for (const n of fixture.nodes) {
    m.append(svg('circle', { cx: n.x, cy: n.y, r: 6, class: 'node' }));
    const [dx, dy, anchor, lines = [n.name]] = LABELS[n.id] || [0, 20, 'middle'];
    const t = svg('text', { x: n.x + dx, y: n.y + dy, class: 'label', 'text-anchor': anchor });
    lines.forEach((line, i) => { const s = svg('tspan', { x: n.x + dx, dy: i ? '1.1em' : 0 }); s.textContent = line; t.append(s); });
    m.append(t);
  }
}

// ---------- lift simulation ----------
function setLiftOverride(liftId, status) {
  if (status) state.liftOverrides[liftId] = status; else delete state.liftOverrides[liftId];
  const ids = Object.keys(state.liftOverrides);
  $('#sim-status').textContent = ids.length ? `Simulated report: ${ids.map((i) => `${nameOf(i)} (${i}) out of service`).join(', ')}.` : 'Lift status: as published in the fixture.';
  $('#sim-clear').hidden = !ids.length;
  trace.log('status.simulated', { liftOverrides: { ...state.liftOverrides } });
  drawMap();
}

// ---------- guided tour ----------
const TOUR = {
  async plan() {
    setLiftOverride('L-BRIDGE-E', null);
    state.constraints = { from: 'N-STATION', to: 'N-MUSEUM', stepFree: true, minCrossingGrade: 'B' };
    writeForm();
    await plan();
  },
  async lift() {
    state.constraints = { from: 'N-STATION', to: 'N-MUSEUM', stepFree: true, minCrossingGrade: 'B' };
    writeForm();
    setLiftOverride('L-BRIDGE-E', 'out_of_service');
    await plan();
  },
  consent() { return askVenue('V-MUSEUM'); },
  refusal() { return askVenue('V-BANDSTAND'); },
  async noroute() {
    state.constraints = { from: 'N-STATION', to: 'N-OBSERVATORY', stepFree: true, minCrossingGrade: 'B' };
    writeForm();
    await plan();
  },
};

// ---------- live agent key handling ----------
function setByokStatus(msg) { $('#byok-status').textContent = msg; }

$('#byok-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const endpoint = $('#byok-endpoint').value.trim();
  const model = $('#byok-model').value.trim();
  const key = $('#byok-key').value;
  $('#byok-key').value = '';
  try {
    rt.checkEndpoint(endpoint);
    if (!model || key.length < 8) throw new Error('Enter a model name and a key');
  } catch (err) {
    setByokStatus(`Not held: ${err.message}.`);
    return;
  }
  if (byok) trace.forgetSecrets();
  byok = { endpoint, model, key };
  trace.registerSecret(key);
  trace.log('byok.held', { endpointOrigin: new URL(endpoint).origin, model });
  $('#planner-live').disabled = false;
  $('#planner-live').checked = true;
  setByokStatus(`Key held in memory for this tab. Live agent on (${new URL(endpoint).host}, ${model}).`);
});

$('#byok-forget').addEventListener('click', () => {
  byok = null;
  trace.forgetSecrets();
  $('#byok-key').value = '';
  $('#planner-live').disabled = true;
  document.querySelector('input[name=planner][value=builtin]').checked = true;
  trace.log('byok.forgotten', {});
  setByokStatus('No key held. The live agent is off.');
});

// ---------- wiring ----------
$('#plan-form').addEventListener('submit', (e) => { e.preventDefault(); readForm(); plan(); });
$('#sim-clear').addEventListener('click', () => { setLiftOverride('L-BRIDGE-E', null); announce('Simulated lift report cleared.'); });
document.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', async () => {
  if (!actions) return;
  trace.log('tour.step', { step: b.dataset.step });
  await TOUR[b.dataset.step]();
  b.closest('li').classList.add('done');
}));
$('#trace-show').addEventListener('click', (e) => {
  const pre = $('#trace-out');
  const open = pre.hidden;
  pre.hidden = !open;
  if (open) pre.textContent = trace.export();
  e.currentTarget.setAttribute('aria-expanded', String(open));
  e.currentTarget.textContent = open ? 'Hide trace' : 'Show trace';
});
$('#insp-open').addEventListener('click', () => { renderInspector(); $('#inspector').showModal(); });
$('#insp-close').addEventListener('click', () => $('#inspector').close());
$('#insp-attack').addEventListener('click', () => runAttacks().catch((e) => { $('#insp-attack-status').textContent = `Attack run failed: ${e.message}`; $('#insp-attack').disabled = false; }));
$('#trace-export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([trace.export()], { type: 'application/json' }));
  const a = el('a', { href: url, download: 'aidroute-trace.json' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

boot();
