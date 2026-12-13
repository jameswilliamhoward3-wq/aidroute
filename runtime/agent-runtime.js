// AidRoute agent runtime v0.2.0 (MVP Profile 0.3). Dependency-free ES module that runs unchanged in browsers and Node.
// Everything here fails closed: invalid input throws or yields a "rejected" verdict, never a silent pass.

export const VERSION = '0.2.1';
export const ID_PATTERN = '^(N|S|L|X|C|V)-[A-Z0-9]+(-[A-Z0-9]+)*$';

export class AidRouteError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Minimal JSON Schema subset. Unknown keywords are errors, so a schema can never
// rely on a check this validator would silently skip.
// ---------------------------------------------------------------------------
const KEYWORDS = new Set(['type', 'required', 'properties', 'additionalProperties', 'items', 'enum', 'const',
  'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'uniqueItems', 'description', 'title']);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

export function lintSchema(schema, path = '$', errors = []) {
  if (!schema || typeOf(schema) !== 'object') { errors.push(`${path}: schema must be an object`); return errors; }
  for (const k of Object.keys(schema)) if (!KEYWORDS.has(k)) errors.push(`${path}: unsupported schema keyword "${k}"`);
  if (schema.pattern !== undefined) { try { new RegExp(schema.pattern, 'u'); } catch { errors.push(`${path}: invalid pattern`); } }
  for (const [k, s] of Object.entries(schema.properties || {})) lintSchema(s, `${path}.properties.${k}`, errors);
  if (schema.items) lintSchema(schema.items, `${path}.items`, errors);
  if (typeOf(schema.additionalProperties) === 'object') lintSchema(schema.additionalProperties, `${path}.additionalProperties`, errors);
  return errors;
}

export function validate(schema, value, path = '$', errors = []) {
  if (!schema || typeOf(schema) !== 'object') { errors.push(`${path}: schema must be an object`); return errors; }
  for (const k of Object.keys(schema)) if (!KEYWORDS.has(k)) errors.push(`${path}: unsupported schema keyword "${k}"`);
  const t = typeOf(value);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((x) => x === t || (x === 'number' && t === 'integer'))) {
      errors.push(`${path}: expected ${types.join('|')}, got ${t}`);
      return errors;
    }
  }
  if (has(schema, 'const') && value !== schema.const) errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: must be one of ${schema.enum.join(', ')}`);
  if (t === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${path}: does not match ${schema.pattern}`);
  }
  if (t === 'number' || t === 'integer') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: above ${schema.maximum}`);
  }
  if (t === 'array') {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errors.push(`${path}: items must be unique`);
    if (schema.items) value.forEach((v, i) => validate(schema.items, v, `${path}[${i}]`, errors));
  }
  if (t === 'object') {
    for (const r of schema.required || []) if (!has(value, r)) errors.push(`${path}: missing required "${r}"`);
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (has(props, k)) validate(props[k], v, `${path}.${k}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: unexpected property "${k}"`);
      else if (typeOf(schema.additionalProperties) === 'object') validate(schema.additionalProperties, v, `${path}.${k}`, errors);
    }
  }
  return errors;
}

export function assertValid(schema, value, label) {
  const errors = validate(schema, value);
  if (errors.length) throw new AidRouteError('schema_invalid', `${label} failed schema validation: ${errors.slice(0, 3).join('; ')}`, errors);
  return value;
}

// ---------------------------------------------------------------------------
// Schemas for the published documents (MVP Profile 0.3: agent manifest, Neuro SAN
// HOCON-as-JSON agent network, links.json).
// ---------------------------------------------------------------------------
const str = (maxLength = 300) => ({ type: 'string', minLength: 1, maxLength });
const strList = (maxItems, maxLength) => ({ type: 'array', maxItems, items: str(maxLength) });
const NAME = { type: 'string', pattern: '^[a-z][a-z0-9_]{1,40}$' };
const SEMVER = { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' };
const PURPOSE = { type: 'string', pattern: '^[a-z][a-z0-9-]{1,60}$' };
const relUrl = { type: 'string', minLength: 1, maxLength: 200, pattern: '^(\\./|https://)[^\\s?#@]*$' };
// Peer locations may also be loopback http, for two-origin local testing.
const peerUrl = { type: 'string', minLength: 1, maxLength: 200, pattern: '^(\\./|https://|http://(localhost|127\\.0\\.0\\.1)(:\\d+)?/)[^\\s?#@]*$' };
const OPEN_OBJECT = { type: 'object' };

export const MANIFEST_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['brand', 'about', 'networks', 'llm_router', 'allowed_peers', 'peer_policy', 'agent_mcp', 'linking', 'deployment'],
  properties: {
    // nsDeploy reads brand as a display string (reference engine.js passes manifest.brand to the trace and session).
    brand: str(80),
    about: {
      type: 'object', additionalProperties: false, required: ['version', 'description', 'synthetic_data', 'personal_data'],
      properties: { version: SEMVER, description: str(600), synthetic_data: { const: true }, personal_data: { const: 'none' } },
    },
    networks: {
      type: 'array', minItems: 1, maxItems: 8,
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'front_man', 'hocon', 'description', 'tags', 'sample_queries'],
        properties: { name: NAME, front_man: NAME, hocon: relUrl, description: str(600), tags: strList(10, 40), sample_queries: strList(10, 200) },
      },
    },
    llm_router: {
      type: 'object', additionalProperties: false, required: ['default', 'byok', 'project_key', 'peer_override'],
      properties: { default: { enum: ['builtin_deterministic'] }, byok: { enum: ['none', 'optional_memory_only'] }, project_key: { const: false }, peer_override: { const: false } },
    },
    allowed_peers: { type: 'array', maxItems: 10, items: peerUrl },
    peer_policy: {
      type: 'object', additionalProperties: false, required: ['mode', 'callers', 'purposes', 'consent', 'sly_data', 'max_depth'],
      properties: {
        // Reference manifestAllowsPeer: "closed" means only allowed_peers; "open" would allow any origin.
        mode: { const: 'closed' }, deny_origins: { type: 'array', maxItems: 20, items: str(200) },
        callers: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', pattern: '^(\\*|https?://[^\\s/?#@]+)$' } },
        purposes: { type: 'array', maxItems: 10, items: PURPOSE },
        consent: { const: 'explicit_user_origin_purpose' }, sly_data: { const: 'deny_by_default' },
        max_depth: { type: 'integer', minimum: 1, maximum: 4 },
      },
    },
    agent_mcp: { type: 'object', additionalProperties: false, required: ['enabled'], properties: { enabled: { type: 'boolean' }, url: relUrl, note: str(300) } },
    // Reference shape (pizza_agent-manifest.json). links.json itself always sits at the site base (engine.js _loadPublishedLinks).
    linking: {
      type: 'object', additionalProperties: false, required: ['protocol', 'exports', 'imports'],
      properties: {
        protocol: { const: 'nsdeploy-link/v1' },
        exports: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['network', 'front_man', 'aliases', 'url'], properties: { network: NAME, front_man: NAME, aliases: { type: 'array', maxItems: 8, items: NAME }, url: NAME } } },
        imports: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['network', 'reference'], properties: { network: NAME, reference: NAME, links: relUrl } } },
        link_updates: { type: 'object', additionalProperties: false, properties: { mode: { const: 'browser-local' } } },
      },
    },
    deployment: {
      type: 'object', additionalProperties: false, required: ['mode', 'static', 'backend', 'cors'],
      properties: { mode: { const: 'static' }, static: { const: true }, backend: { const: false }, cors: str(200), build: str(120) },
    },
    // Reference actions protocol v1: agentTools are action names without the website_ prefix; module exports registerActions.
    actions: {
      type: 'object', additionalProperties: false, required: ['version', 'module', 'agentTools'],
      properties: { version: { const: 1 }, module: relUrl, agentTools: { type: 'array', maxItems: 20, uniqueItems: true, items: { type: 'string', pattern: '^[a-z_]{1,40}$' } } },
    },
  },
};

export const LINKS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['version', 'networks'],
  properties: { version: { const: 1 }, networks: { type: 'object', additionalProperties: { type: 'object', additionalProperties: peerUrl } } },
};

// Tool kinds this runtime executes below the front man (anything else fails closed):
//   site_action - toolbox "website_<action>" (reference runner: a site action, no code shipped)
//   verifier    - coded class aidroute.verify_plan (deterministic evidence/closure check)
//   table       - data-only leaf agent with instructions and args {table, key} over commondefs.replacement_values
export const TOOL_KINDS = ['site_action', 'verifier', 'table'];
export const TOOL_CLASSES = ['aidroute.verify_plan'];
const SLY = { type: 'object', additionalProperties: false, required: ['sly_data'], properties: { sly_data: { type: 'array', maxItems: 10, uniqueItems: true, items: NAME } } };
const TOOL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['name', 'function'],
  properties: {
    name: NAME,
    function: { type: 'object', additionalProperties: false, required: ['description'], properties: { description: str(600), parameters: OPEN_OBJECT } },
    instructions: str(2000),
    tools: { type: 'array', maxItems: 16, uniqueItems: true, items: NAME },
    class: { enum: TOOL_CLASSES },
    toolbox: { type: 'string', pattern: '^website_[a-z_]{1,40}$' },
    args: OPEN_OBJECT,
    allow: { type: 'object', additionalProperties: false, properties: { to_downstream: SLY, from_downstream: SLY } },
  },
};

export const NETWORK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['metadata', 'max_steps', 'tools'],
  properties: {
    metadata: {
      type: 'object', additionalProperties: false, required: ['name', 'version', 'description'],
      properties: { name: NAME, version: SEMVER, description: str(600), tags: strList(10, 40), sample_queries: strList(10, 200) },
    },
    // model_name is an optional hint that this runtime ignores (the caller's router decides). AidRoute's own networks
    // omit it: the reference kernel pushes llm_config down to every agent and would send the name to the caller's router.
    llm_config: { type: 'object', additionalProperties: false, properties: { model_name: str(80), temperature: { type: 'number', minimum: 0, maximum: 2 } } },
    // Symbolic peer references, bound by links.json (reference kernel AgentNetwork.linkSlots).
    link_slots: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, required: ['description', 'purpose'], properties: { description: str(300), purpose: PURPOSE } } },
    max_steps: { type: 'integer', minimum: 1, maximum: 32 },
    commondefs: {
      type: 'object', additionalProperties: false,
      properties: { replacement_strings: { type: 'object', additionalProperties: str(2000) }, replacement_values: OPEN_OBJECT },
    },
    tools: { type: 'array', minItems: 1, maxItems: 16, items: TOOL_SCHEMA },
  },
};

export function validateManifest(m) {
  assertValid(MANIFEST_SCHEMA, m, 'Agent manifest');
  const names = m.networks.map((n) => n.name);
  if (new Set(names).size !== names.length) throw new AidRouteError('schema_invalid', 'Agent manifest network names must be unique');
  return m;
}

export function validateLinks(l) {
  assertValid(LINKS_SCHEMA, l, 'links.json');
  const re = new RegExp(NAME.pattern, 'u');
  for (const [net, peers] of Object.entries(l.networks)) {
    for (const k of [net, ...Object.keys(peers)]) if (!re.test(k)) throw new AidRouteError('schema_invalid', `links.json name "${k}" is not a valid network name`);
  }
  return l;
}

export const frontMan = (net) => net.tools[0];
export const toolOfClass = (net, cls) => net.tools.find((t) => t.class === cls);
export const linkSlots = (net) => Object.keys(net.link_slots || {});
export function toolKind(t) {
  if (t.toolbox) return t.class || t.args ? 'invalid' : 'site_action';
  if (t.class) return t.class === 'aidroute.verify_plan' ? 'verifier' : 'invalid';
  return t.instructions && typeof t.args?.table === 'string' && typeof t.args?.key === 'string' ? 'table' : 'invalid';
}
const SECRET_NAME = /authori[sz]ation|api[-_]?key|apikey|secret|token|password|passwd|cookie|bearer|byok|^key$/i;

// Neuro SAN rule: {name} in instructions is replaced from commondefs.replacement_strings.
export function instructionsFor(net, tool) {
  const map = net.commondefs?.replacement_strings || {};
  return (tool.instructions || '').replace(/\{([a-z_]+)\}/g, (m, k) => (has(map, k) ? map[k] : m));
}

// Structural schema plus graph rules. The first tool is the front man. Fail closed on:
// unknown/write site actions, unexecutable tools, local cycles, a planner without a verifier,
// external references without an explicit sly_data rule, or a secret-like sly_data key.
export function validateNetwork(net, { actions = {}, kinds = TOOL_KINDS } = {}) {
  assertValid(NETWORK_SCHEMA, net, 'Agent network');
  const errors = [];
  const byName = new Map(net.tools.map((t) => [t.name, t]));
  if (byName.size !== net.tools.length) errors.push('tool names must be unique');
  const slots = new Set(linkSlots(net));
  for (const s of slots) if (byName.has(s)) errors.push(`link slot "${s}" collides with a tool name`);
  const fm = frontMan(net);
  if (!fm.instructions || !fm.tools?.length || !fm.function.parameters) errors.push(`front man "${fm.name}" needs instructions, tools and function.parameters`);
  if (fm.class || fm.toolbox || fm.args) errors.push(`front man "${fm.name}" must be an agent, not a coded, toolbox or table tool`);
  for (const t of net.tools) {
    if (t.function.parameters) lintSchema(t.function.parameters, `${t.name}.parameters`, errors);
    const kind = t === fm ? 'front_man' : toolKind(t);
    if (kind === 'invalid') errors.push(`tool "${t.name}" is not a toolbox site action, the verifier class or a data-only table agent`);
    else if (kind !== 'front_man' && !kinds.includes(kind)) errors.push(`tool "${t.name}" is a ${kind} tool, which is not allowed here`);
    if (kind === 'site_action') {
      if (t.toolbox !== t.name) errors.push(`toolbox tool "${t.name}" must be named after its site action "${t.toolbox}"`);
      if (!has(actions, t.toolbox)) errors.push(`tool "${t.name}" is not a known site action`);
      else if (actions[t.toolbox].mode !== 'read') errors.push(`tool "${t.name}" is a write action; writes need user confirmation and may not be agent tools`);
    }
    if (kind === 'verifier') {
      const a = t.args || {};
      if (a.citation_required !== true || typeof a.fixture !== 'string' || !new RegExp(relUrl.pattern, 'u').test(a.fixture)) errors.push(`verifier "${t.name}" needs args.citation_required true and a relative args.fixture`);
      try { new RegExp(a.id_pattern, 'u'); } catch { errors.push(`verifier "${t.name}" args.id_pattern is not a valid pattern`); }
      if (!t.function.parameters) errors.push(`verifier "${t.name}" needs function.parameters (the plan schema)`);
    }
    if (kind === 'table') {
      const table = net.commondefs?.replacement_values?.[t.args?.table];
      if (typeOf(table) !== 'object' || typeof t.args?.key !== 'string') errors.push(`table tool "${t.name}" needs args.table naming an object in commondefs.replacement_values and args.key`);
    }
    if (kind !== 'front_man' && t.tools?.length) errors.push(`tool "${t.name}" is a leaf and may not list tools`);
    for (const ref of t.tools || []) {
      if (slots.has(ref)) {
        if (!t.allow?.to_downstream) errors.push(`tool "${t.name}" references peer "${ref}" without an explicit allow.to_downstream.sly_data rule`);
      } else if (!byName.has(ref)) errors.push(`tool "${t.name}" references unknown tool "${ref}"`);
    }
    for (const dir of ['to_downstream', 'from_downstream']) {
      for (const k of t.allow?.[dir]?.sly_data || []) if (SECRET_NAME.test(k)) errors.push(`tool "${t.name}" may not allowlist secret-like sly_data key "${k}"`);
    }
  }
  const usesSite = (fm.tools || []).some((r) => byName.get(r)?.toolbox);
  if (usesSite && !(fm.tools || []).some((r) => byName.get(r)?.class === 'aidroute.verify_plan')) errors.push(`front man "${fm.name}" reads site data but has no verifier`);
  // Local composition must be acyclic.
  const state = new Map();
  const visit = (name, path) => {
    if (state.get(name) === 1) { errors.push(`tool cycle: ${[...path, name].join(' -> ')}`); return; }
    if (state.get(name) === 2 || !byName.has(name)) return;
    state.set(name, 1);
    for (const r of byName.get(name).tools || []) if (!slots.has(r)) visit(r, [...path, name]);
    state.set(name, 2);
  };
  visit(fm.name, []);
  if (errors.length) throw new AidRouteError('network_invalid', `Agent network rejected: ${errors[0]}`, errors);
  return net;
}

// Manifest entry and its HOCON document must agree on name and front man.
export function checkNetworkEntry(entry, net) {
  if (net.metadata.name !== entry.name) throw new AidRouteError('network_invalid', `Network "${net.metadata.name}" does not match manifest entry "${entry.name}"`);
  if (frontMan(net).name !== entry.front_man) throw new AidRouteError('network_invalid', `Front man "${frontMan(net).name}" does not match manifest front_man "${entry.front_man}"`);
  return net;
}

// ---------------------------------------------------------------------------
// Fixture, status and route planning (deterministic Planner Agent).
// ---------------------------------------------------------------------------
const GRADE = { A: 3, B: 2, C: 1 };
const COLLECTIONS = ['nodes', 'segments', 'lifts', 'crossings', 'closures', 'venues'];

export function indexFixture(fx) {
  const idx = new Map();
  for (const kind of COLLECTIONS) for (const o of fx[kind] || []) idx.set(o.id, { ...o, kind });
  return idx;
}

export function validateFixture(fx) {
  const errors = [];
  if (fx?.synthetic !== true) errors.push('fixture must be explicitly labelled "synthetic": true');
  if (fx?.personalData !== 'none') errors.push('fixture must declare "personalData": "none"');
  const re = new RegExp(ID_PATTERN, 'u');
  const seen = new Set();
  for (const kind of COLLECTIONS) {
    if (!Array.isArray(fx?.[kind])) { errors.push(`fixture.${kind} must be an array`); continue; }
    for (const o of fx[kind]) {
      if (!re.test(o.id ?? '')) errors.push(`bad id ${o.id}`);
      if (seen.has(o.id)) errors.push(`duplicate id ${o.id}`);
      seen.add(o.id);
    }
  }
  if (errors.length) throw new AidRouteError('fixture_invalid', errors[0], errors);
  const idx = indexFixture(fx);
  const isKind = (id, kind) => idx.get(id)?.kind === kind;
  for (const s of fx.segments) {
    if (!isKind(s.from, 'nodes') || !isKind(s.to, 'nodes')) errors.push(`${s.id} has unknown endpoint`);
    if (!(s.lengthM > 0)) errors.push(`${s.id} needs a positive length`);
    if (s.liftId && !isKind(s.liftId, 'lifts')) errors.push(`${s.id} references unknown lift`);
    if (s.crossingId && !isKind(s.crossingId, 'crossings')) errors.push(`${s.id} references unknown crossing`);
  }
  for (const c of fx.closures) if (!isKind(c.segmentId, 'segments')) errors.push(`${c.id} closes unknown segment`);
  for (const x of fx.crossings) if (!GRADE[x.grade]) errors.push(`${x.id} has unknown grade`);
  for (const v of fx.venues) if (!isKind(v.nodeId, 'nodes')) errors.push(`${v.id} at unknown node`);
  if (errors.length) throw new AidRouteError('fixture_invalid', errors[0], errors);
  return fx;
}

export function liftStatus(fx, liftId, overrides = {}) {
  return has(overrides, liftId) ? overrides[liftId] : fx.lifts.find((l) => l.id === liftId)?.status ?? 'unknown';
}

// Why a segment cannot be used under the given constraints. Empty array = usable.
export function blockersFor(seg, fx, ctx) {
  const out = [];
  for (const c of fx.closures) if (c.segmentId === seg.id) out.push({ id: c.id, reason: `${seg.id} closed: ${c.reason}` });
  if (seg.liftId) {
    const st = liftStatus(fx, seg.liftId, ctx.liftOverrides);
    if (st !== 'operational') out.push({ id: seg.liftId, reason: `lift on ${seg.id} is ${String(st).replaceAll('_', ' ')}` });
  }
  if (ctx.stepFree && !seg.stepFree) out.push({ id: seg.id, reason: `not step-free (${seg.note || 'steps'})` });
  if (seg.crossingId) {
    const x = fx.crossings.find((c) => c.id === seg.crossingId);
    if (GRADE[x.grade] < GRADE[ctx.minCrossingGrade || 'C']) out.push({ id: x.id, reason: `${x.id} is grade ${x.grade}, below required ${ctx.minCrossingGrade}` });
  }
  return out;
}

const uniq = (a) => [...new Set(a)];

export function planRoute(fx, request, status = {}) {
  const idx = indexFixture(fx);
  const { from, to } = request;
  for (const id of [from, to]) if (idx.get(id)?.kind !== 'nodes') throw new AidRouteError('unknown_node', `Unknown node ${id}`);
  if (from === to) throw new AidRouteError('same_endpoints', 'Start and destination are the same place');
  const ctx = { ...request.constraints, liftOverrides: status.liftOverrides || {} };
  const usable = fx.segments.filter((s) => blockersFor(s, fx, ctx).length === 0);

  // Dijkstra; ties broken by node id so output is deterministic.
  const dist = new Map([[from, 0]]);
  const prev = new Map();
  const done = new Set();
  for (;;) {
    let u = null;
    for (const [n, d] of dist) if (!done.has(n) && (u === null || d < dist.get(u) || (d === dist.get(u) && n < u))) u = n;
    if (u === null || u === to) break;
    done.add(u);
    for (const s of usable) {
      const v = s.from === u ? s.to : s.to === u ? s.from : null;
      if (!v || done.has(v)) continue;
      const nd = dist.get(u) + s.lengthM;
      if (!dist.has(v) || nd < dist.get(v)) { dist.set(v, nd); prev.set(v, s); }
    }
  }
  const name = (id) => idx.get(id).name;

  if (!dist.has(to)) {
    // Cite the blocked segments that directly join what the person can reach to what can reach the
    // destination; if those areas are further apart, fall back to everything blocking the origin's area.
    const near = new Set([to]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const s of usable) for (const [a, b] of [[s.from, s.to], [s.to, s.from]]) if (near.has(a) && !near.has(b)) { near.add(b); grew = true; }
    }
    const edge = fx.segments.filter((s) => done.has(s.from) !== done.has(s.to));
    const joining = edge.filter((s) => near.has(s.from) || near.has(s.to));
    const boundary = (joining.length ? joining : edge).map((s) => s.id);
    const blockers = boundary.flatMap((id) => blockersFor(idx.get(id), fx, ctx));
    return {
      status: 'no_route', from, to, nodeIds: [], segmentIds: [], totalLengthM: 0,
      citations: uniq([from, to, ...boundary, ...blockers.map((b) => b.id)]),
      blockers,
      summary: `No suitable route from ${name(from)} to ${name(to)} under your access needs. ${blockers.length} blocker(s): ${blockers.map((b) => b.reason).join('; ')}.`.slice(0, 600),
    };
  }

  const segs = [];
  for (let n = to; n !== from; ) { const s = prev.get(n); segs.unshift(s); n = s.from === n ? s.to : s.from; }
  const nodeIds = [from];
  for (const s of segs) nodeIds.push(s.from === nodeIds.at(-1) ? s.to : s.from);
  const lifts = segs.map((s) => s.liftId).filter(Boolean);
  const crossings = segs.map((s) => s.crossingId).filter(Boolean);
  const total = segs.reduce((a, s) => a + s.lengthM, 0);
  const access = ctx.stepFree ? 'Step-free route' : 'Route';
  return {
    status: 'route', from, to, nodeIds, segmentIds: segs.map((s) => s.id), totalLengthM: total,
    citations: uniq([from, to, ...segs.map((s) => s.id), ...lifts, ...crossings]),
    blockers: [],
    summary: `${access}, ${total} m: ${nodeIds.map(name).join(' → ')}.${lifts.length ? ` Uses lift(s) ${lifts.join(', ')}.` : ''}`.slice(0, 600),
  };
}

// ---------------------------------------------------------------------------
// Evidence/Closure Verification Agent (deterministic, independent of the planner).
// ---------------------------------------------------------------------------
export function verifyPlan(plan, fx, request, status, outputSchema, idPattern) {
  const checks = [];
  const add = (check, ok, detail) => checks.push({ check, ok: Boolean(ok), detail: String(detail).slice(0, 400) });
  const done = () => ({ verdict: checks.every((c) => c.ok) ? 'verified' : 'rejected', checks, citations: Array.isArray(plan?.citations) ? plan.citations.filter((c) => typeof c === 'string') : [] });

  const errs = validate(outputSchema, plan);
  add('schema', !errs.length, errs.length ? errs.slice(0, 3).join('; ') : 'Plan matches the planner output schema');
  if (errs.length) return done();

  const idx = indexFixture(fx);
  const re = new RegExp(idPattern, 'u');
  const unknown = [...plan.citations, ...plan.blockers.map((b) => b.id), ...plan.segmentIds, ...plan.nodeIds].filter((id) => !re.test(id) || !idx.has(id));
  add('grounding', !unknown.length, unknown.length ? `IDs not in ${fx.fixtureId}: ${uniq(unknown).join(', ')}` : `All ${plan.citations.length} cited IDs exist in ${fx.fixtureId}`);
  add('endpoints', plan.from === request.from && plan.to === request.to, `Plan runs ${plan.from} → ${plan.to}; request was ${request.from} → ${request.to}`);
  if (unknown.length) return done();
  const ctx = { ...request.constraints, liftOverrides: status?.liftOverrides || {} };

  if (plan.status === 'route') {
    let at = plan.from;
    let ok = plan.segmentIds.length > 0;
    const walked = [at];
    const blocked = [];
    const used = [];
    let len = 0;
    for (const sid of plan.segmentIds) {
      const s = idx.get(sid);
      if (s.kind !== 'segments') { ok = false; break; }
      if (s.from === at) at = s.to; else if (s.to === at) at = s.from; else { ok = false; break; }
      walked.push(at);
      len += s.lengthM;
      blocked.push(...blockersFor(s, fx, ctx));
      used.push(s.id, ...[s.liftId, s.crossingId].filter(Boolean));
    }
    ok = ok && at === plan.to && JSON.stringify(walked) === JSON.stringify(plan.nodeIds);
    add('continuity', ok, ok ? `${plan.segmentIds.length} connected segments from ${plan.from} to ${plan.to}` : 'Segments do not form a continuous path matching nodeIds');
    add('access', !blocked.length, blocked.length ? blocked.map((b) => b.reason).join('; ') : 'No closures, stepped segments, out-of-service lifts or low-grade crossings on the route');
    const missing = uniq(used).filter((id) => !plan.citations.includes(id));
    add('citations_cover_route', !missing.length, missing.length ? `Route uses uncited IDs: ${missing.join(', ')}` : 'Every segment, lift and crossing used is cited');
    add('length', Math.abs(len - plan.totalLengthM) <= 1, `Fixture length ${len} m; plan says ${plan.totalLengthM} m`);
  } else {
    let independent;
    try { independent = planRoute(fx, request, status); } catch (e) { independent = { status: 'error', segmentIds: [], message: e.message }; }
    add('no_route_confirmed', independent.status === 'no_route',
      independent.status === 'no_route' ? 'Independent search also finds no compliant route' : `A compliant route exists (${independent.segmentIds.join(' > ')}), so "no route" is not supported`);
    const real = plan.blockers.filter((b) => {
      const target = idx.get(b.id);
      const segs = target.kind === 'segments' ? [target] : fx.segments.filter((s) => s.liftId === b.id || s.crossingId === b.id || fx.closures.some((c) => c.id === b.id && c.segmentId === s.id));
      return segs.some((s) => blockersFor(s, fx, ctx).length > 0);
    });
    add('blockers_grounded', plan.blockers.length > 0 && real.length === plan.blockers.length,
      plan.blockers.length ? `${real.length}/${plan.blockers.length} blockers confirmed against fixture status` : 'A "no route" answer must cite at least one blocker');
  }
  return done();
}

export const VERDICT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verdict', 'checks', 'citations'],
  properties: {
    verdict: { enum: ['verified', 'rejected'] },
    checks: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false, required: ['check', 'ok', 'detail'],
        properties: { check: { type: 'string', maxLength: 40 }, ok: { type: 'boolean' }, detail: { type: 'string', maxLength: 400 } },
      },
    },
    citations: { type: 'array', maxItems: 100, items: { type: 'string' } },
  },
};

// Runs the network: front man planner (deterministic or live LLM) → verifier. Only verified plans are "accepted".
export async function runNetwork({ network, fixture, request, status = {}, planner, trace, label = 'deterministic' }) {
  const p = frontMan(network);
  const v = toolOfClass(network, 'aidroute.verify_plan');
  assertValid(p.function.parameters, request, 'Planner input');
  trace?.log('agent.start', { agent: p.name, planner: label, request, liftOverrides: status.liftOverrides || {} });
  let plan;
  try {
    plan = await planner(request);
  } catch (e) {
    trace?.log('agent.error', { agent: p.name, code: e.code || 'planner_error', message: e.message });
    const verification = { verdict: 'rejected', checks: [{ check: 'planner_output', ok: false, detail: String(e.message).slice(0, 400) }], citations: [] };
    return { plan: null, verification, accepted: false, planner: label };
  }
  trace?.log('agent.output', { agent: p.name, plan });
  const verification = verifyPlan(plan, fixture, request, status, v.function.parameters, v.args.id_pattern);
  assertValid(VERDICT_SCHEMA, verification, 'Verifier output');
  trace?.log('agent.output', { agent: v.name, verdict: verification.verdict, failed: verification.checks.filter((c) => !c.ok) });
  return { plan, verification, accepted: verification.verdict === 'verified', planner: label };
}

// ---------------------------------------------------------------------------
// Live Browser Agent path (visitor-supplied key, OpenAI-compatible chat completions).
// The key only ever appears in the Authorization header of the request to the visitor's endpoint.
// ---------------------------------------------------------------------------
export function checkEndpoint(endpoint) {
  let u;
  try { u = new URL(endpoint); } catch { throw new AidRouteError('endpoint_invalid', 'Endpoint must be an absolute URL'); }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new AidRouteError('endpoint_invalid', 'Endpoint must use https (or http on localhost)');
  if (u.username || u.password) throw new AidRouteError('endpoint_invalid', 'Endpoint must not embed credentials');
  if (u.search || u.hash) throw new AidRouteError('endpoint_invalid', 'Endpoint must not have a query string or fragment; the key goes in a header only');
  return u.href;
}

export function buildLlmRequest(byok, messages) {
  if (!byok?.key || !byok?.model) throw new AidRouteError('byok_missing', 'Live agent needs a model and a key');
  return {
    url: checkEndpoint(byok.endpoint),
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${byok.key}` },
      body: JSON.stringify({ model: byok.model, temperature: 0, response_format: { type: 'json_object' }, messages }),
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
    },
  };
}

// The system prompt is the front man's declared instructions, so the network document stays the source of truth.
export async function llmPlan(byok, { request, graph, status, outputSchema, instructions }, fetchImpl = globalThis.fetch) {
  if (!instructions) throw new AidRouteError('llm_config', 'Live planner needs the front man instructions');
  const messages = [
    { role: 'system', content: `${instructions} JSON Schema: ${JSON.stringify(outputSchema)}` },
    { role: 'user', content: JSON.stringify({ request, graph, status }) },
  ];
  const { url, init } = buildLlmRequest(byok, messages);
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new AidRouteError('llm_http', `Endpoint answered HTTP ${res.status}`);
  const body = await res.json();
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new AidRouteError('llm_shape', 'Endpoint reply has no choices[0].message.content');
  try {
    return JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new AidRouteError('llm_json', 'Model reply was not valid JSON');
  }
}

// ---------------------------------------------------------------------------
// Peers (MVP Profile 0.3, section 3.2). After explicit user consent for an origin and
// purpose, fetch the peer's public agent-manifest.json and HOCON JSON over CORS, validate
// both fail-closed, and run the peer's declarative network here, in the caller's browser,
// with the caller's router. Only GETs without credentials or custom headers reach the peer.
// ---------------------------------------------------------------------------
const MAX_DOC_BYTES = 64 * 1024;
const localHttp = (u) => u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);

// Resolves links.json[fromNetwork][peerName] (relative to linkBase, the URL links.json came from)
// to a peer-network URL and checks it against the caller's allowed_peers (relative to the caller page).
// MVP Profile 0.3 section 3.2: the URL's final path component is the network name and the preceding
// path is the site base, which holds agent-manifest.json.
export function resolvePeer({ links, manifest, pageUrl, linkBase = pageUrl, fromNetwork, peerName }) {
  validateLinks(links);
  const map = links.networks[fromNetwork] || {};
  if (!has(map, peerName)) throw new AidRouteError('peer_unlinked', `links.json has no peer "${peerName}" for network "${fromNetwork}"`);
  const page = new URL(pageUrl);
  const target = new URL(map[peerName], linkBase);
  if (target.origin !== page.origin && target.protocol !== 'https:' && !localHttp(target)) throw new AidRouteError('peer_insecure', `Peer ${peerName} must be https or same-origin`);
  if (target.username || target.password || target.search || target.hash) throw new AidRouteError('peer_invalid', `Peer ${peerName} has an unsafe URL`);
  if (target.pathname.split('/').pop() !== peerName) throw new AidRouteError('peer_invalid', `Peer ${peerName} link must end in /${peerName} (section 3.2: final path component is the network name)`);
  const manifestUrl = new URL('agent-manifest.json', target);
  const allowed = manifest.allowed_peers.map((a) => new URL(a, page).href);
  if (!allowed.some((a) => manifestUrl.href.startsWith(a))) throw new AidRouteError('peer_not_allowlisted', `${manifestUrl.origin} is not in allowed_peers`);
  return { name: peerName, url: target.href, manifestUrl: manifestUrl.href, base: new URL('./', manifestUrl).href, origin: manifestUrl.origin };
}

export function assertUnder(url, base) {
  let href;
  try { href = new URL(url, base).href; } catch { throw new AidRouteError('peer_not_allowlisted', 'Peer URL is not valid'); }
  if (!href.startsWith(base)) throw new AidRouteError('peer_not_allowlisted', `${href} is outside the peer base ${base}`);
  return href;
}

// Plain GET: no credentials, no custom headers (so no CORS preflight), no referrer, no redirects, size-capped.
export async function fetchPublicJson(url, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error', mode: 'cors' });
  if (!res.ok) throw new AidRouteError('peer_fetch_failed', `${url} answered HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_DOC_BYTES) throw new AidRouteError('budget_exceeded', `${url} is larger than ${MAX_DOC_BYTES} bytes`);
  try { return JSON.parse(text); } catch { throw new AidRouteError('peer_invalid', `${url} is not JSON`); }
}

export function makeConsent({ granted, origin, purpose }) {
  return Object.freeze({ granted: granted === true, origin: String(origin), purpose: String(purpose) });
}

// Loads and validates a peer network. Stops with an AidRouteError for: missing consent, a peer
// outside allowed_peers, a manifest without the exact network name, a peer policy that refuses
// this caller origin or purpose, an invalid network, a composition cycle, or depth over budget.
export async function loadPeerNetwork({ links, manifest, pageUrl, linkBase = pageUrl, fromNetwork, peerName, consent, fetchImpl = globalThis.fetch, trace, stack = [`${new URL(pageUrl).origin}#${fromNetwork}`] }) {
  const target = resolvePeer({ links, manifest, pageUrl, linkBase, fromNetwork, peerName });
  if (consent?.granted !== true || consent.origin !== target.origin || !consent.purpose) {
    throw new AidRouteError('consent_required', `No user consent covers ${target.origin}; nothing was fetched`);
  }
  const key = `${target.origin}#${peerName}`;
  if (stack.includes(key)) throw new AidRouteError('composition_cycle', `Composition cycle: ${[...stack, key].join(' -> ')}`);
  // stack[0] is the caller's own network, so stack.length is this peer's depth.
  if (stack.length > manifest.peer_policy.max_depth) throw new AidRouteError('budget_exceeded', `Peer depth ${stack.length} exceeds max_depth ${manifest.peer_policy.max_depth}`);
  trace?.log('peer.fetch', { peer: peerName, url: target.manifestUrl });
  const peerManifest = validateManifest(await fetchPublicJson(target.manifestUrl, fetchImpl));
  const entry = peerManifest.networks.find((n) => n.name === peerName);
  if (!entry) throw new AidRouteError('peer_network_missing', `Peer manifest has no network named exactly "${peerName}"`);
  const callerOrigin = new URL(pageUrl).origin;
  const pol = peerManifest.peer_policy;
  if (!pol.callers.includes('*') && !pol.callers.includes(callerOrigin)) throw new AidRouteError('origin_not_permitted', `Peer policy does not accept callers from ${callerOrigin}`);
  if (!pol.purposes.includes(consent.purpose)) throw new AidRouteError('purpose_not_permitted', `Peer policy does not accept purpose "${consent.purpose}"`);
  const hoconUrl = assertUnder(entry.hocon, target.base);
  trace?.log('peer.fetch', { peer: peerName, url: hoconUrl });
  // Peers get no site actions and no verifier class: only declarative tools run for them.
  const network = checkNetworkEntry(entry, validateNetwork(await fetchPublicJson(hoconUrl, fetchImpl), { actions: {}, kinds: ['table'] }));
  const nested = linkSlots(network).filter((s) => network.tools.some((t) => (t.tools || []).includes(s)));
  const children = [];
  if (nested.length) {
    const linksUrl = assertUnder('links.json', target.base);
    const peerLinks = await fetchPublicJson(linksUrl, fetchImpl);
    for (const child of nested) {
      children.push(await loadPeerNetwork({ links: peerLinks, manifest, pageUrl, linkBase: linksUrl, fromNetwork: peerName, peerName: child, consent, fetchImpl, trace, stack: [...stack, key] }));
    }
  }
  trace?.log('peer.validated', { peer: peerName, origin: target.origin, front_man: entry.front_man, max_steps: network.max_steps });
  return { name: peerName, origin: target.origin, network, children, peerRouterIgnored: peerManifest.llm_router };
}

export const PEER_RESULT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['status', 'network', 'key', 'router', 'synthetic', 'citations', 'sly_data_received'],
  properties: {
    status: { enum: ['ok', 'refused'] }, network: NAME, key: { type: 'string', maxLength: 60 },
    router: { enum: ['builtin_deterministic', 'byok'] },
    reason: { enum: ['not_found', 'not_published', 'malformed_request'] }, note: { type: 'string', maxLength: 200 },
    data: OPEN_OBJECT, synthetic: { const: true },
    citations: { type: 'array', maxItems: 10, items: { type: 'string', pattern: '^[A-Z]{1,4}-[A-Z0-9]+(-[A-Z0-9]+)*$' } },
    sly_data_received: { type: 'array', maxItems: 10, items: { type: 'string' } },
  },
};

// Runs a loaded peer network locally. The router is always the caller's; the peer's llm_config
// and manifest llm_router are ignored. sly_data reaches the peer only through the caller front
// man's allow.to_downstream.sly_data allowlist (empty = nothing). Every agent or tool call costs
// one step against min(caller max_steps, peer max_steps).
export function executePeerNetwork({ peer, input, slyData = {}, callerNetwork, router, trace }) {
  if (!['builtin_deterministic', 'byok'].includes(router?.kind)) throw new AidRouteError('router_invalid', 'A caller router is required');
  const net = peer.network;
  const fm = frontMan(net);
  const budget = Math.min(callerNetwork.max_steps, net.max_steps);
  let steps = 0;
  const step = (what) => { if (++steps > budget) throw new AidRouteError('budget_exceeded', `Step ${steps} (${what}) exceeds the budget of ${budget}`); };
  const allow = frontMan(callerNetwork).allow?.to_downstream?.sly_data || [];
  const forwarded = Object.fromEntries(Object.entries(slyData).filter(([k]) => allow.includes(k) && !SECRET_NAME.test(k)));
  trace?.log('peer.run', { peer: peer.name, router: router.kind, peer_llm_config_ignored: net.llm_config ?? null, sly_data_forwarded: Object.keys(forwarded) });
  const base = { network: net.metadata.name, key: '', router: router.kind, synthetic: true, citations: [], sly_data_received: Object.keys(forwarded) };
  step(fm.name);
  if (validate(fm.function.parameters, input).length) return { ...base, status: 'refused', reason: 'malformed_request', note: 'Input does not match the front man parameters.' };
  let result = null;
  for (const ref of fm.tools) {
    if (has(net.link_slots || {}, ref)) continue; // nested peers were validated at load; this runtime runs table tools only
    const tool = net.tools.find((t) => t.name === ref);
    step(tool.name);
    const table = net.commondefs.replacement_values[tool.args.table];
    const k = String(input[tool.args.key]).slice(0, 60);
    const row = has(table, k) ? table[k] : null;
    result = !row ? { ...base, key: k, status: 'refused', reason: 'not_found', note: 'This peer does not know that key.' }
      : row.published !== true ? { ...base, key: k, status: 'refused', reason: 'not_published', note: 'The operator has not published this to agents.' }
        : { ...base, key: k, status: 'ok', data: row.data ?? {}, ...(row.note ? { note: String(row.note) } : {}), citations: row.citation ? [row.citation] : [] };
    break;
  }
  if (!result) throw new AidRouteError('peer_invalid', 'Peer front man has no runnable tool');
  return assertValid(PEER_RESULT_SCHEMA, JSON.parse(JSON.stringify(result)), 'Peer result');
}

// ---------------------------------------------------------------------------
// Trace with automatic secret redaction (on write and again on export).
// ---------------------------------------------------------------------------
const SECRET_KEY = /authori[sz]ation|api[-_]?key|apikey|secret|token|password|passwd|cookie|bearer|^key$/i;
const SECRET_PATTERNS = [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi];

export function redact(value, secrets = []) {
  const list = [...secrets].filter((s) => typeof s === 'string' && s.length >= 4).sort((a, b) => b.length - a.length);
  const scrub = (s) => {
    for (const sec of list) s = s.split(sec).join('[REDACTED]');
    for (const re of SECRET_PATTERNS) s = s.replace(re, '[REDACTED]');
    return s;
  };
  const walk = (v) => {
    if (typeof v === 'string') return scrub(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k), SECRET_KEY.test(k) ? '[REDACTED]' : walk(x)]));
    return v;
  };
  return walk(value);
}

export function createTrace() {
  const events = [];
  const secrets = new Set();
  return {
    registerSecret(s) { if (typeof s === 'string' && s.length >= 4) secrets.add(s); },
    forgetSecrets() { secrets.clear(); },
    log(type, data = {}) { events.push(redact({ seq: events.length + 1, type, data }, secrets)); },
    events() { return redact(events, secrets); },
    export() {
      return JSON.stringify(redact({ traceVersion: 'aidroute.trace/0.1', runtime: VERSION, syntheticData: true, events }, secrets), null, 2);
    },
  };
}
