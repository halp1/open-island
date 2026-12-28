import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { load } from './dsh-host.mjs'

let available = true
try { await load('cordis') } catch (error) {
  if (process.env.DSH_PACKAGE_ROOT) throw error
  available = false
}

const hostURL = new URL('./dsh-host.mjs', import.meta.url).href
const pluginURL = new URL('../../Sources/OpenIslandApp/Resources/open-island-dsh/open-island-dsh.js', import.meta.url).href

test('loaded sessions and an unavailable bridge never keep a host process alive', {
  skip: !available && 'Set DSH_PACKAGE_ROOT for real API coverage',
}, () => {
  const script = `
    import { createSession, load, mountSessions, registerAgent, sessionHost } from ${JSON.stringify(hostURL)}
    import * as observer from ${JSON.stringify(pluginURL)}
    const { Context } = await load('cordis')
    const { AgentRegistry } = await load('dsh-agent')
    const ctx = new Context()
    await mountSessions(ctx, await sessionHost())
    const session = await createSession(ctx, 'live-at-exit', { cwd: '/workspace' })
    await ctx.plugin(AgentRegistry).inertia
    await registerAgent(ctx, { id: session.id, session, ctx })
    const plugin = ctx.plugin(observer, { socketPath: '/tmp/oi-dsh-not-running/bridge.sock' })
    await plugin.inertia
    if (plugin.state !== 2) throw new Error('Observer did not activate')
    // Intentionally leave the session and observer loaded, as at normal CLI exit.
  `
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    timeout: 2000,
    encoding: 'utf8',
  })
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stderr, '')
})
