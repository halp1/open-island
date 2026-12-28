// Differences between published DSH hosts, so each integration test runs against
// the version DSH_PACKAGE_ROOT names. DSH 0.3 moved SessionStore to its own
// package, and builds a Session from separately created session data.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const resolver = () => process.env.DSH_PACKAGE_ROOT
  ? createRequire(join(process.env.DSH_PACKAGE_ROOT, 'package.json')) : createRequire(import.meta.url)

export const load = async name => import(pathToFileURL(resolver().resolve(`@deepseek-ai/${name}`)).href)

/** Session classes and the plugins a SessionStore needs, in mount order. */
export async function sessionHost() {
  const { SessionProjectionRegistry } = await load('dsh-session-projection')
  const core = await load('dsh-session')
  if (core.default) return { SessionStore: core.default, plugins: [core.default, SessionProjectionRegistry] }
  const { SessionStore } = await load('dsh-session-store')
  const { default: SessionData } = await load('dsh-session-data-persisted')
  return { SessionStore, plugins: [SessionData, SessionStore, SessionProjectionRegistry] }
}

export async function mountSessions(ctx, host) {
  for (const plugin of host.plugins) await ctx.plugin(plugin).inertia
}

/** Create and publish one live Session owned by `ctx`. */
export async function createSession(ctx, id, meta = {}) {
  const data = ctx.get('sessionData')
  if (!data) return ctx.sessions.create(id, { meta })
  const session = ctx.sessions.prepare(await data.create(id, meta), { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(session), `test session ${id}`)
  ctx.sessions.announce(session)
  return session
}

/** Publish one live root Agent. DSH 0.3 removed the registry's combined `register`. */
export async function registerAgent(ctx, agent) {
  if (typeof ctx.agents.register === 'function') return ctx.agents.register(agent)
  ctx.effect(() => ctx.agents.enter(agent), `test agent ${agent.id}`)
  await ctx.agents.announce(agent, 'create')
}
