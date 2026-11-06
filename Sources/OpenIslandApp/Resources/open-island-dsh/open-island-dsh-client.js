// DSH loads client files as lazy closure factories, not raw ESM.
window.__ModuleLoader__.load({
  id: 'open-island-dsh',
  factory: () => {
    const name = 'open-island-dsh'
    const inject = ['connection', 'sessions', 'uiWorkspace', 'conversation']
    const channel = '/api'

    function apply(ctx) {
      ctx.effect(() => {
        const lifetime = new AbortController()
        const clientId = crypto.randomUUID()
        let pollController
        let focusEpoch = 0
        let generation = 0
        // Both ordinary browser tabs and installed apps can navigate. Mini views
        // do not own a full workspace and must not consume a chat selection.
        const eligible = () => !window.dshMiniWindow && location.hash !== '#dsh-mini-preview'
        const focused = () => document.visibilityState === 'visible' && document.hasFocus()
        const selected = id => (ctx.sessions.retainInfo(id).getSnapshot().retainedBy.mainView ?? 0) > 0
        const call = async (endpoint, payload, signal = lifetime.signal) => {
          const result = await ctx.connection.rpc.call(channel, `open-island-dsh/${endpoint}`, { client_id: clientId, ...payload }, signal)
          if (!result.ok || result.value?.ok !== true) throw new Error('focus relay unavailable')
          return result.value
        }
        const delay = ms => new Promise(resolve => {
          const timer = setTimeout(done, ms)
          function done() {
            clearTimeout(timer)
            lifetime.signal.removeEventListener('abort', done)
            resolve()
          }
          lifetime.signal.addEventListener('abort', done, { once: true })
          if (lifetime.signal.aborted) done()
        })
        const nextPaint = () => new Promise(resolve => {
          const timer = setTimeout(done, 80)
          const frame = requestAnimationFrame(done)
          function done() {
            clearTimeout(timer)
            cancelAnimationFrame(frame)
            lifetime.signal.removeEventListener('abort', done)
            resolve()
          }
          lifetime.signal.addEventListener('abort', done, { once: true })
        })

        async function focus(command, ownGeneration) {
          const current = () => !lifetime.signal.aborted && ownGeneration === generation
            && Date.now() < command.expires_at && eligible()
          if (!current()) return false
          ctx.uiWorkspace.openSession(command.session_id)
          let observedSelection = false
          const deadline = Math.min(command.expires_at, Date.now() + 4000)
          while (current() && Date.now() < deadline) {
            if (selected(command.session_id)) {
              observedSelection = true
              const scope = ctx.sessions.scope(command.session_id)
              const snapshot = scope && ctx.sessions.sessionOf(scope)?.getSnapshot()
              if (snapshot?.removed || snapshot?.openState === 'error') return false
              if (snapshot?.openState === 'open') {
                // Navigation success is independent of OS/document focus and
                // editor mounting. Focus the composer only when it is useful.
                if (focused()) {
                  try { ctx.conversation.input.for(scope).focus() } catch {}
                }
                await nextPaint()
                return current() && selected(command.session_id)
              }
            } else if (observedSelection) {
              return false
            }
            await delay(30)
          }
          return false
        }

        function changed() {
          if (focused()) focusEpoch += 1
          pollController?.abort()
        }
        window.addEventListener('focus', changed)
        window.addEventListener('blur', changed)
        document.addEventListener('visibilitychange', changed)
        if (focused()) focusEpoch += 1

        async function loop() {
          while (!lifetime.signal.aborted) {
            if (!eligible()) {
              await delay(1000)
              continue
            }
            pollController = new AbortController()
            const abort = () => pollController?.abort()
            lifetime.signal.addEventListener('abort', abort, { once: true })
            try {
              // Keep the legacy capability field for older host companions.
              const result = await call('poll', { standalone: true, focused: focused(), focus_epoch: focusEpoch }, pollController.signal)
              const command = result?.command
              if (command && typeof command.request_id === 'string' && typeof command.session_id === 'string'
                && Number.isFinite(command.expires_at)) {
                const ownGeneration = ++generation
                void focus(command, ownGeneration).catch(() => false).then(ok => {
                  if (lifetime.signal.aborted || ownGeneration !== generation) return
                  return call('ack', { request_id: command.request_id, ok }).catch(() => {})
                })
              }
            } catch {
              if (!pollController.signal.aborted) await delay(500)
            } finally {
              lifetime.signal.removeEventListener('abort', abort)
            }
          }
        }
        void loop()
        return () => {
          generation += 1
          lifetime.abort()
          pollController?.abort()
          window.removeEventListener('focus', changed)
          window.removeEventListener('blur', changed)
          document.removeEventListener('visibilitychange', changed)
          void call('leave', {}, AbortSignal.timeout(500)).catch(() => {})
        }
      }, 'open-island-dsh: existing web view conversation selection')
    }
    return { name, inject, apply }
  },
})
