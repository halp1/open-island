import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

const source = await readFile(new URL('../../Sources/OpenIslandApp/Resources/open-island-dsh/open-island-dsh-client.js', import.meta.url), 'utf8')
const clientId = '5a1b0c00-1234-4567-89ab-123456789abc'
const flush = () => new Promise(resolve => setImmediate(resolve))

class Events extends EventTarget {
  listeners = new Map()
  addEventListener(type, listener, options) {
    super.addEventListener(type, listener, options)
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }
  removeEventListener(type, listener, options) {
    super.removeEventListener(type, listener, options)
    this.listeners.get(type)?.delete(listener)
  }
  emit(type, data) {
    const event = new Event(type)
    if (data !== undefined) Object.defineProperty(event, 'data', { value: data })
    this.dispatchEvent(event)
  }
  get listenerCount() {
    return [...this.listeners.values()].reduce((sum, listeners) => sum + listeners.size, 0)
  }
}

function observable(snapshot) {
  const listeners = new Set()
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(value) {
      snapshot = value
      for (const listener of [...listeners]) listener()
    },
    get listenerCount() { return listeners.size },
  }
}

function browser(t, { focused = true, mini = false, autoSelect = true, composerThrows = false } = {}) {
  let now = 100_000
  let nextTimer = 0
  let nextFrame = 0
  const timers = new Map()
  const frames = new Map()
  const clock = {
    setTimeout(callback, delay) {
      const id = ++nextTimer
      timers.set(id, { callback, at: now + delay })
      return id
    },
    clearTimeout: id => timers.delete(id),
    paint() {
      const pending = [...frames.values()]
      frames.clear()
      for (const callback of pending) callback(now)
    },
    advance(ms) {
      const target = now + ms
      let fired = 0
      while (true) {
        const first = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!first) break
        assert.ok(++fired < 100, 'Unexpected repeating timer')
        now = first[1].at
        timers.delete(first[0])
        first[1].callback()
      }
      now = target
    },
    get timerCount() { return timers.size },
    get frameCount() { return frames.size },
  }
  const window = Object.assign(new Events(), {
    dshMiniWindow: mini ? {} : undefined,
  })
  const document = Object.assign(new Events(), {
    visibilityState: 'visible',
    hasFocus: () => focused,
  })
  const streams = []
  class EventSource extends Events {
    constructor(url) {
      super()
      this.url = url
      this.closed = false
      streams.push(this)
    }
    close() { this.closed = true }
  }
  const entries = new Map()
  function entry(id) {
    if (!entries.has(id)) {
      entries.set(id, {
        scope: { id },
        retention: observable({ retainedBy: {} }),
        history: observable({ openState: 'cold', removed: false }),
      })
    }
    return entries.get(id)
  }
  let selected
  function select(id) {
    const previous = selected
    selected = id
    if (previous && previous !== id) entry(previous).retention.set({ retainedBy: {} })
    if (id) entry(id).retention.set({ retainedBy: { mainView: 1 } })
  }
  const calls = []
  const opened = []
  const composerFocus = []
  const draft = Object.freeze({ text: 'Keep this unsent draft', attachments: ['existing.png'] })
  let cleanup
  let module
  window.__ModuleLoader__ = { load: value => { module = value } }
  const ctx = {
    effect: callback => { cleanup = callback() },
    connection: { rpc: { call: async (channel, endpoint, payload, signal) => {
      assert.equal(channel, '/open-island-dsh')
      assert.ok(['presence', 'ack'].includes(endpoint), 'Only event-driven presence and acknowledgements are allowed')
      calls.push({ endpoint, payload: JSON.parse(JSON.stringify(payload)), signal })
      return { ok: true, value: { ok: true } }
    } } },
    uiWorkspace: { openSession: id => {
      opened.push(id)
      const target = entry(id)
      if (target.history.getSnapshot().openState === 'cold') target.history.set({ openState: 'loading', removed: false })
      if (autoSelect) select(id)
    } },
    sessions: {
      retainInfo: id => entry(id).retention,
      scope: id => entry(id).retention.getSnapshot().retainedBy.mainView ? entry(id).scope : undefined,
      sessionOf: scope => entry(scope.id).history,
    },
    conversation: { input: { for: scope => ({
      focus() {
        composerFocus.push(scope.id)
        if (composerThrows) throw new Error('Editor has not mounted')
      },
      getSnapshot: () => draft,
      set() { assert.fail('Navigation must not mutate a draft') },
    }) } },
  }
  runInNewContext(source, {
    window, document, location: { hash: '' }, crypto: { randomUUID: () => clientId },
    AbortController, EventSource, encodeURIComponent,
    Date: class extends Date { static now() { return now } },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    requestAnimationFrame: callback => {
      const id = ++nextFrame
      frames.set(id, callback)
      return id
    },
    cancelAnimationFrame: id => frames.delete(id),
  })
  const plugin = module.factory(() => assert.fail('No dependency is required'))
  plugin.apply(ctx)
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    cleanup?.()
  }
  t.after(dispose)
  return {
    calls, opened, streams, clock, window, document, composerFocus, draft, select, dispose,
    get selected() { return selected },
    get acks() { return calls.filter(call => call.endpoint === 'ack').map(call => call.payload) },
    get subscriptions() {
      return [...entries.values()].reduce((sum, value) => sum + value.retention.listenerCount + value.history.listenerCount, 0)
    },
    history(id, openState, removed = false) { entry(id).history.set({ openState, removed }) },
    focus(value) { focused = value },
    command(sessionId, requestId, expiresAt = now + 2000) {
      streams[0].emit('message', JSON.stringify({ session_id: sessionId, request_id: requestId, expires_at: expiresAt }))
    },
  }
}

test('one persistent SSE stream registers on real events without idle network traffic or timers', async t => {
  const client = browser(t)
  assert.equal(client.streams.length, 1)
  assert.equal(client.streams[0].url, `open-island-dsh/events?client_id=${clientId}&focused=true&focus_epoch=1`)
  assert.equal(client.calls.length, 0)
  client.streams[0].emit('open')
  assert.deepEqual(client.calls[0].payload, { client_id: clientId, focused: true, focus_epoch: 1 })
  client.clock.advance(60_000)
  client.streams[0].emit('error')
  await flush()
  assert.equal(client.calls.length, 1)
  assert.equal(client.clock.timerCount, 0)
  client.focus(false)
  client.window.emit('blur')
  client.document.visibilityState = 'hidden'
  client.document.emit('visibilitychange')
  assert.equal(client.calls.length, 3)
  assert.equal(client.calls[2].payload.focused, false)
  client.document.visibilityState = 'visible'
  client.focus(true)
  client.window.emit('focus')
  assert.ok(client.calls[3].payload.focus_epoch > client.calls[2].payload.focus_epoch)
  client.streams[0].emit('open')
  assert.deepEqual(client.calls[4].payload, client.calls[3].payload)
  client.clock.advance(600_000)
  assert.equal(client.calls.length, 5)
  assert.equal(client.streams.length, 1)
  assert.ok(client.calls.every(call => call.endpoint === 'presence'))
})

test('an ordinary unfocused tab opens exact stored history only after mainView retention and history readiness', async t => {
  const client = browser(t, { focused: false, autoSelect: false })
  const id = 'stored/中文?literal#id'
  assert.ok(client.streams[0].url.includes('focused=false&focus_epoch=0'))
  client.command(id, 'stored')
  assert.deepEqual(client.opened, [id])
  assert.equal(client.acks.length, 0)
  assert.equal(client.clock.timerCount, 1)
  client.history(id, 'open')
  client.clock.paint()
  await flush()
  assert.equal(client.acks.length, 0)
  client.select(id)
  assert.equal(client.clock.frameCount, 1)
  assert.equal(client.acks.length, 0)
  client.clock.paint()
  await flush()
  assert.deepEqual(client.acks, [{ client_id: clientId, request_id: 'stored', ok: true }])
  assert.equal(client.composerFocus.length, 0)
  assert.equal(client.subscriptions, 0)
  assert.equal(client.clock.timerCount, 0)
  assert.deepEqual(client.draft, { text: 'Keep this unsent draft', attachments: ['existing.png'] })
})

test('latest pushed navigation wins and later user navigation is never clobbered', async t => {
  const client = browser(t, { composerThrows: true })
  client.command('alpha', 'a')
  assert.equal(client.subscriptions, 2)
  client.command('beta', 'b')
  assert.equal(client.subscriptions, 2)
  client.history('alpha', 'open')
  client.clock.paint()
  await flush()
  assert.equal(client.acks.length, 0)
  client.history('beta', 'open')
  assert.equal(client.acks.length, 0)
  client.clock.paint()
  await flush()
  assert.deepEqual(client.acks, [{ client_id: clientId, request_id: 'b', ok: true }])
  assert.deepEqual(client.composerFocus, ['beta'])
  client.command('gamma', 'c')
  client.history('gamma', 'open')
  assert.equal(client.clock.frameCount, 1)
  client.select('user-selected-chat')
  client.clock.paint()
  await flush()
  assert.deepEqual(client.acks[1], { client_id: clientId, request_id: 'c', ok: false })
  assert.equal(client.selected, 'user-selected-chat')
  assert.deepEqual(client.opened, ['alpha', 'beta', 'gamma'])
  assert.deepEqual(client.composerFocus, ['beta'])
  assert.equal(client.subscriptions, 0)
  assert.equal(client.clock.timerCount, 0)
})

test('history errors, removal and a once-only deadline fail without polling', async t => {
  const client = browser(t)
  for (const [id, state, removed] of [['broken', 'error', false], ['removed', 'open', true]]) {
    client.command(id, id)
    client.history(id, state, removed)
    await flush()
    assert.equal(client.acks.at(-1).request_id, id)
    assert.equal(client.acks.at(-1).ok, false)
    assert.equal(client.subscriptions, 0)
    assert.equal(client.clock.timerCount, 0)
  }
  client.command('never-ready', 'deadline')
  client.clock.advance(1999)
  await flush()
  assert.equal(client.acks.length, 2)
  client.clock.advance(1)
  await flush()
  assert.deepEqual(client.acks[2], { client_id: clientId, request_id: 'deadline', ok: false })
  assert.equal(client.subscriptions, 0)
  assert.equal(client.clock.timerCount, 0)
  client.clock.advance(60_000)
  assert.equal(client.calls.length, 3)
})

test('malformed or expired SSE messages cannot navigate or supersede valid work', async t => {
  const client = browser(t)
  client.command('valid', 'valid')
  for (const data of ['{', 'null', '[]', '{}', '{"request_id":"x","session_id":"x","expires_at":"later"}']) {
    client.streams[0].emit('message', data)
  }
  client.command('expired', 'expired', 0)
  client.command('', 'empty')
  client.history('valid', 'open')
  client.clock.paint()
  await flush()
  assert.deepEqual(client.opened, ['valid'])
  assert.deepEqual(client.acks, [{ client_id: clientId, request_id: 'valid', ok: true }])
})

test('disposal closes SSE and aborts pending navigation, subscriptions, renders and RPC lifetime', async t => {
  for (const renderPending of [false, true]) {
    const client = browser(t)
    client.streams[0].emit('open')
    client.command('pending', 'pending')
    if (renderPending) client.history('pending', 'open')
    client.dispose()
    assert.equal(client.streams[0].closed, true)
    assert.equal(client.streams[0].listenerCount, 0)
    assert.equal(client.window.listenerCount, 0)
    assert.equal(client.document.listenerCount, 0)
    assert.equal(client.calls[0].signal.aborted, true)
    assert.equal(client.subscriptions, 0)
    assert.equal(client.clock.timerCount, 0)
    assert.equal(client.clock.frameCount, 0)
    client.history('pending', 'open')
    client.command('after-disposal', 'late')
    client.window.emit('focus')
    client.clock.advance(60_000)
    client.clock.paint()
    await flush()
    assert.deepEqual(client.opened, ['pending'])
    assert.equal(client.calls.length, 1)
    assert.equal(client.acks.length, 0)
  }
  const mini = browser(t, { mini: true })
  assert.equal(mini.streams.length, 0)
  assert.equal(mini.calls.length, 0)
  assert.equal(mini.clock.timerCount, 0)
})
