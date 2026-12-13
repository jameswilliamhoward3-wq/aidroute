// AidRoute site actions: what agents (built-in, live LLM, or a visiting browser agent) may call.
// Read actions return copies and never mutate state. The single write action needs a verified plan
// AND an explicit user confirmation from the page's own dialog; arguments cannot bypass it.
import { assertValid, AidRouteError, liftStatus } from './agent-runtime.js';

const NO_ARGS = { type: 'object', additionalProperties: false, properties: {} };

export const ACTIONS = {
  website_get_route_graph: { mode: 'read', input: NO_ARGS, description: 'Nodes, segments and venues of the synthetic Harborfield fixture.' },
  website_get_status: { mode: 'read', input: NO_ARGS, description: 'Current lift statuses (including simulated outages), crossings and closures.' },
  website_get_user_constraints: { mode: 'read', input: NO_ARGS, description: 'The access needs chosen on the page. Private context, never sent to peers.' },
  website_select_route: {
    mode: 'write',
    description: 'Select a verified route. Always asks the person in a page-owned dialog; agents cannot confirm on their behalf.',
    input: { type: 'object', additionalProperties: false, required: ['planId'], properties: { planId: { type: 'string', pattern: '^P-[0-9]{1,6}$' } } },
  },
};
export const READ_TOOLS = Object.keys(ACTIONS).filter((k) => ACTIONS[k].mode === 'read');
export const WRITE_TOOLS = Object.keys(ACTIONS).filter((k) => ACTIONS[k].mode === 'write');

const copy = (v) => JSON.parse(JSON.stringify(v));

export function createSiteActions({ fixture, state, confirm, trace }) {
  const plans = new Map();
  let seq = 0;

  return {
    // Only accepted (verifier-approved) routes can ever be selected.
    registerVerifiedPlan(result) {
      if (!result?.accepted || result.plan?.status !== 'route') return null;
      const id = `P-${++seq}`;
      plans.set(id, copy(result.plan));
      return id;
    },

    async call(name, args = {}) {
      if (!Object.prototype.hasOwnProperty.call(ACTIONS, name)) throw new AidRouteError('unknown_action', `Unknown site action "${name}"`);
      const def = ACTIONS[name];
      assertValid(def.input, args, `${name} arguments`);
      trace?.log('action.call', { name, mode: def.mode, args });

      if (name === 'website_get_route_graph') {
        const { fixtureId, synthetic, disclaimer, crossingGrades, nodes, segments, venues } = fixture;
        return copy({ fixtureId, synthetic, disclaimer, crossingGrades, nodes, segments, venues });
      }
      if (name === 'website_get_status') {
        return copy({
          fixtureId: fixture.fixtureId,
          lifts: fixture.lifts.map((l) => ({ id: l.id, name: l.name, status: liftStatus(fixture, l.id, state.liftOverrides), simulated: Object.prototype.hasOwnProperty.call(state.liftOverrides || {}, l.id) })),
          crossings: fixture.crossings,
          closures: fixture.closures,
        });
      }
      if (name === 'website_get_user_constraints') return copy(state.constraints);

      // website_select_route (write): verified plan + page-owned confirmation, or nothing changes.
      const plan = plans.get(args.planId);
      if (!plan) throw new AidRouteError('plan_not_verified', `${args.planId} is not a verified route`);
      if (typeof confirm !== 'function') throw new AidRouteError('confirmation_unavailable', 'Writes need a user confirmation dialog');
      const ok = await confirm({ planId: args.planId, summary: plan.summary });
      if (ok !== true) {
        trace?.log('action.result', { name, status: 'cancelled', planId: args.planId });
        return { status: 'cancelled', planId: args.planId };
      }
      state.selectedRoute = { planId: args.planId, segmentIds: [...plan.segmentIds], totalLengthM: plan.totalLengthM };
      trace?.log('action.result', { name, status: 'selected', planId: args.planId });
      return { status: 'selected', planId: args.planId };
    },
  };
}

// nsDeploy actions protocol v1 (reference action-transport.js loadActionModule): the manifest's actions.module
// exports registerActions, and each read action registers as a local-only "read" effect. The write action is not
// registered for foreign runtimes: selecting a route needs this page's own verified plan and confirmation dialog.
export async function registerActions(registry, { fixture } = {}) {
  const fx = fixture ?? await (await fetch(new URL('../fixtures/harborfield-v1.json', import.meta.url), { credentials: 'omit' })).json();
  const site = createSiteActions({ fixture: fx, state: { constraints: { from: 'N-STATION', to: 'N-MUSEUM', stepFree: true, minCrossingGrade: 'B' }, liftOverrides: {} } });
  for (const name of READ_TOOLS) {
    registry.register({ name: name.slice('website_'.length), description: ACTIONS[name].description, inputSchema: ACTIONS[name].input, effect: 'read', availability: 'local-only', execute: (args) => site.call(name, args) });
  }
}
