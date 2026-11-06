import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { lstat, access, readFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createFocusRelay } from '../../Sources/OpenIslandApp/Resources/open-island-dsh/open-island-dsh.js'

const signal = () => new AbortController().signal
const presence = (id, epoch = 1, focused = true) => ({ client_id: id, focused, focus_epoch: epoch })
async function until(check) {
  const deadline = Date.now() + 2000
  while (!check()) {
    assert.ok(Date.now() < deadline, 'Expected focus transition')
    await delay(5)
  }
}
function send(path, line, halfClose = false) {
  return new Promise((resolve, reject) => {
    const socket = connect(path, () => halfClose ? socket.end(line) : socket.write(line))
    let text = ''
    socket.on('error', reject)
    socket.on('data', chunk => {
      text += chunk
      if (text.includes('\n')) {
        resolve(JSON.parse(text.trim()))
        socket.destroy()
      }
    })
  })
}

test('private push relay targets one connected view and rejects stale clicks and acknowledgements', async t => {
  const live = new Set(['alpha', 'beta', '中文'])
  const relay = await createFocusRelay({ hasSession: id => live.has(id), timeoutMs: 500 })
  t.after(() => relay.close())
  const stat = await lstat(relay.socketPath)
  assert.equal(stat.mode & 0o777, 0o600)
  assert.equal(stat.uid, process.getuid())
  assert.ok(stat.isSocket())
  assert.match(relay.socketPath, /^\/tmp\/oi-dsh-focus-[a-f0-9]+\/focus\.sock$/)
  const parent = await lstat(dirname(relay.socketPath))
  assert.equal(parent.mode & 0o777, 0o700)
  const older = []
  const recent = []
  relay.subscribe(presence('older'), command => older.push(command))
  relay.subscribe(presence('recent'), command => recent.push(command))
  await delay(30)
  assert.equal(older.length + recent.length, 0)
  const first = send(relay.socketPath, '{"session_id":"alpha"}\n', true)
  await until(() => recent.length === 1)
  const commandA = recent[0]
  assert.equal(commandA.session_id, 'alpha')
  assert.equal(older.length, 0)
  assert.deepEqual(await relay.rpc('ack', { client_id: 'older', request_id: commandA.request_id, ok: true }, signal()), { ok: false, error: 'superseded' })
  const second = send(relay.socketPath, '{"session_id":"beta"}\n')
  await until(() => recent.length === 2)
  const commandB = recent[1]
  assert.deepEqual(await first, { ok: false, error: 'superseded' })
  assert.equal(commandB.session_id, 'beta')
  assert.deepEqual(await relay.rpc('ack', { client_id: 'recent', request_id: commandA.request_id, ok: true }, signal()), { ok: false, error: 'superseded' })
  live.delete('beta')
  await relay.rpc('ack', { client_id: 'recent', request_id: commandB.request_id, ok: true }, signal())
  assert.deepEqual(await second, { ok: false, error: 'not-found' })
  await relay.rpc('presence', presence('older', 2), signal())
  const unicode = send(relay.socketPath, '{"session_id":"中文"}\n')
  await until(() => older.length === 1)
  assert.equal(older[0].session_id, '中文')
  await relay.rpc('ack', { client_id: 'older', request_id: older[0].request_id, ok: true }, signal())
  assert.deepEqual(await unicode, { ok: true })
  await relay.close()
  await assert.rejects(access(relay.socketPath), { code: 'ENOENT' })
})

test('unfocused views receive push and disconnected generations cannot consume another jump', async t => {
  const relay = await createFocusRelay({ hasSession: () => true, timeoutMs: 180 })
  t.after(() => relay.close())
  const commands = []
  const oldDisconnect = relay.subscribe(presence('view', 0, false), command => commands.push(command))
  const currentDisconnect = relay.subscribe(presence('view', 0, false), command => commands.push(command))
  oldDisconnect()
  const native = send(relay.socketPath, '{"session_id":"target"}\n')
  await until(() => commands.length === 1)
  await relay.rpc('ack', { client_id: 'view', request_id: commands[0].request_id, ok: true }, signal())
  assert.deepEqual(await native, { ok: true })
  const abandoned = send(relay.socketPath, '{"session_id":"target"}\n')
  await until(() => commands.length === 2)
  currentDisconnect()
  assert.deepEqual(await abandoned, { ok: false, error: 'focus-failed' })
  assert.deepEqual(await send(relay.socketPath, '{"session_id":"target"}\n'), { ok: false, error: 'no-client' })
})

test('push relay bounds invalid input, cold registration, deadlines, and disposal', async t => {
  const relay = await createFocusRelay({ hasSession: id => id === 'live', timeoutMs: 150 })
  t.after(() => relay.close())
  for (const line of ['null\n', '{"session_id":""}\n', '{"session_id":"live","eval":"no"}\n', '{}\n{}\n', 'x'.repeat(8193)]) {
    assert.deepEqual(await send(relay.socketPath, line), { ok: false, error: 'invalid-request' })
  }
  assert.deepEqual(await send(relay.socketPath, '{"session_id":"missing"}\n'), { ok: false, error: 'not-found' })
  assert.deepEqual(await send(relay.socketPath, '{"session_id":"live"}\n'), { ok: false, error: 'no-client' })
  const cold = send(relay.socketPath, '{"session_id":"live"}\n')
  await delay(10)
  const commands = []
  relay.subscribe(presence('cold-view'), command => commands.push(command))
  await until(() => commands.length === 1)
  assert.equal(commands[0].session_id, 'live')
  assert.deepEqual(await cold, { ok: false, error: 'timeout' })
  let closed = false
  relay.subscribe(presence('another-view'), () => {}, () => { closed = true })
  await relay.close()
  assert.equal(closed, true)
  assert.deepEqual(await relay.rpc('presence', presence('cold-view'), signal()), { ok: false, error: 'disposed' })
})

test('connection and stream registries reject overload without unbounded work', async t => {
  const relay = await createFocusRelay({ hasSession: () => true, timeoutMs: 500 })
  t.after(() => relay.close())
  const sockets = await Promise.all(Array.from({ length: 16 }, () => new Promise((resolve, reject) => {
    const socket = connect(relay.socketPath, () => resolve(socket))
    socket.on('error', reject)
  })))
  t.after(() => sockets.forEach(socket => socket.destroy()))
  assert.deepEqual(await send(relay.socketPath, '{"session_id":"live"}\n'), { ok: false, error: 'busy' })
  const disconnect = Array.from({ length: 16 }, (_, index) => relay.subscribe(presence(`view-${index}`), () => {}))
  assert.equal(relay.subscribe(presence('overflow'), () => {}), undefined)
  disconnect[0]()
  assert.equal(typeof relay.subscribe(presence('replacement'), () => {}), 'function')
  assert.equal(relay.subscribe({ ...presence('bad'), focus_epoch: -1 }, () => {}), undefined)
})

test('teardown does not recursively remove unrelated files from its private directory', async () => {
  const relay = await createFocusRelay({ hasSession: () => true })
  const directory = dirname(relay.socketPath)
  assert.match(directory, /^\/tmp\/oi-dsh-focus-[a-f0-9]+$/)
  const marker = directory + '/unrelated.txt'
  await writeFile(marker, 'unrelated owner file', { flag: 'wx' })
  try {
    await relay.close()
    assert.equal(await readFile(marker, 'utf8'), 'unrelated owner file')
    await assert.rejects(access(relay.socketPath), { code: 'ENOENT' })
  } finally {
    await unlink(marker)
    await rmdir(directory)
  }
})
