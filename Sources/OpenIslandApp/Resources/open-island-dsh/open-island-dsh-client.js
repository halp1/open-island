// DSH loads client files as lazy closure factories, not raw ESM.
window.__ModuleLoader__.load({
  id: 'open-island-dsh',
  factory: require => {
    const name = 'open-island-dsh'
    const inject = ['connection', 'sessions', 'uiWorkspace', 'conversation']
    const channel = 'api/open-island-dsh'

    function apply(ctx) {
      ctx.effect(() => {
        // Ordinary tabs and installed apps both own workspaces. Mini views do not.
        const eligible = () => !window.dshMiniWindow && location.hash !== '#dsh-mini-preview'
        if (!eligible()) return
        const lifetime = new AbortController()
        const clientId = crypto.randomUUID()
        const focused = () => document.visibilityState === 'visible' && document.hasFocus()
        let focusEpoch = focused() ? 1 : 0
        let navigation
        const call = async (endpoint, payload) => {
          const response = await fetch(`${channel}/${endpoint}`, {
            method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ client_id: clientId, ...payload }), signal: lifetime.signal,
          })
          if (!response.ok) throw new Error('focus relay unavailable')
          const result = await response.json()
          if (result?.ok !== true) throw new Error('focus relay unavailable')
          return result
        }

        function focus(command, signal) {
          return new Promise(resolve => {
            const retention = ctx.sessions.retainInfo(command.session_id)
            let observedSelection = false
            let session
            let stopRetention
            let stopSession
            let deadlineTimer
            let renderTimer
            let frame
            let rendering = false
            let settled = false
            const current = () => !signal.aborted && !lifetime.signal.aborted
              && Date.now() < command.expires_at && eligible()
            const selected = () => (retention.getSnapshot().retainedBy.mainView ?? 0) > 0
            function finish(ok) {
              if (settled) return
              settled = true
              clearTimeout(deadlineTimer)
              clearTimeout(renderTimer)
              if (frame !== undefined) cancelAnimationFrame(frame)
              stopRetention?.()
              stopSession?.()
              signal.removeEventListener('abort', abort)
              resolve(ok)
            }
            const abort = () => finish(false)
            function rendered() {
              if (settled) return
              try {
                const snapshot = session?.getSnapshot()
                if (!current() || !selected() || snapshot?.removed || snapshot?.openState !== 'open') return finish(false)
                // History and main-view selection establish success. An editor
                // need not exist, especially in an ordinary unfocused tab.
                if (focused()) {
                  const scope = ctx.sessions.scope(command.session_id)
                  if (scope) {
                    try { ctx.conversation.input.for(scope).focus() } catch {}
                  }
                }
                finish(current() && selected())
              } catch { finish(false) }
            }
            function changed() {
              if (settled) return
              try {
                if (!current()) return finish(false)
                const isSelected = selected()
                if (observedSelection && !isSelected) return finish(false)
                if (isSelected) observedSelection = true
                const scope = ctx.sessions.scope(command.session_id)
                const nextSession = scope && ctx.sessions.sessionOf(scope)
                if (nextSession !== session) {
                  stopSession?.()
                  session = nextSession
                  stopSession = session?.subscribe(changed)
                }
                const snapshot = session?.getSnapshot()
                if (snapshot?.removed || snapshot?.openState === 'error') return finish(false)
                if (isSelected && snapshot?.openState === 'open' && !rendering) {
                  rendering = true
                  // One bounded render wait, never a history or network poll.
                  renderTimer = setTimeout(rendered, 80)
                  frame = requestAnimationFrame(rendered)
                }
              } catch { finish(false) }
            }
            signal.addEventListener('abort', abort, { once: true })
            if (!current()) return finish(false)
            deadlineTimer = setTimeout(() => finish(false), Math.min(4000, command.expires_at - Date.now()))
            try {
              // Navigate exactly once. Later user selection must never be reset.
              ctx.uiWorkspace.openSession(command.session_id)
              stopRetention = retention.subscribe(changed)
              changed()
            } catch { finish(false) }
          })
        }

        function presence() {
          if (!lifetime.signal.aborted && eligible()) {
            void call('presence', { focused: focused(), focus_epoch: focusEpoch }).catch(() => {})
          }
        }
        function changed() {
          focusEpoch += 1
          presence()
        }
        const events = new EventSource(`api/open-island-dsh/events?client_id=${encodeURIComponent(clientId)}&focused=${focused()}&focus_epoch=${focusEpoch}`)
        function message(event) {
          if (lifetime.signal.aborted || !eligible()) return
          let command
          try { command = JSON.parse(event.data) } catch { return }
          if (!command || typeof command.request_id !== 'string' || !command.request_id
            || typeof command.session_id !== 'string' || !command.session_id
            || !Number.isFinite(command.expires_at) || command.expires_at <= Date.now()) return
          navigation?.abort()
          const controller = new AbortController()
          navigation = controller
          void focus(command, controller.signal).catch(() => false).then(ok => {
            if (lifetime.signal.aborted || controller.signal.aborted || navigation !== controller) return
            return call('ack', { request_id: command.request_id, ok }).catch(() => {})
          })
        }
        events.addEventListener('open', presence)
        events.addEventListener('message', message)
        window.addEventListener('focus', changed)
        window.addEventListener('blur', changed)
        document.addEventListener('visibilitychange', changed)
        return () => {
          lifetime.abort()
          navigation?.abort()
          events.removeEventListener('open', presence)
          events.removeEventListener('message', message)
          events.close()
          window.removeEventListener('focus', changed)
          window.removeEventListener('blur', changed)
          document.removeEventListener('visibilitychange', changed)
        }
      }, 'open-island-dsh: existing web view conversation selection')
    }
    return { name, inject, apply }
  },
})
