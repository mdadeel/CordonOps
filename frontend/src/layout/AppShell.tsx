import type { ReactNode } from 'react'
import { NAVIGATION, NAV_GROUPS } from '@/config/navigation'
import { ROLES } from '@/api/fixtures/consoleFixtures'
import { useConsole } from '@/state/useConsole'
import { Button, Chip } from '@/shared/ui'
import { fmtPct } from '@/shared/lib/format'

function isActive(path: string, route: string) {
  const clean = route.split('?')[0]
  return clean.startsWith('/incidents/') ? path === '/incidents' : path === clean
}

export function AppShell({ path, children }: { path: string; children: ReactNode }) {
  const { state, storageWarning, feedback, update, record, notify, reset } = useConsole()
  const readOnly = !state.telemetryA && !state.telemetryB
  const healthTone = state.apiInstances === 0 || readOnly ? 'danger' : state.apiInstances < 2 || !state.workerUp ? 'warn' : 'lime'
  const groups = NAV_GROUPS.map((group) => ({ group, items: NAVIGATION.filter((item) => item.group === group) }))

  function changeRole(role: typeof state.role) {
    if (role === state.role) return
    update({ role })
    record('ROLE_CHANGED', `Active role changed to ${ROLES.find((item) => item.id === role)?.label}.`)
    notify('Console permissions updated.')
  }

  function setLevel(level: number) {
    if (state.role === 'manager' || state.role === 'owner') {
      notify('Only SRE on call or Platform engineer can change autonomy.')
      return
    }
    if (state.killSwitch && level !== 0) {
      notify('Kill switch holds every incident at L0.')
      return
    }
    update({ autonomy: level, previousAutonomy: state.killSwitch ? state.previousAutonomy : level })
    record('AUTONOMY_CHANGED', `Autonomy set to L${level}.`)
  }

  function toggleKill() {
    if (state.role === 'manager' || state.role === 'owner') {
      notify('Only SRE on call or Platform engineer can change the kill switch.')
      return
    }
    const enabled = !state.killSwitch
    update({
      killSwitch: enabled,
      autonomy: enabled ? 0 : state.previousAutonomy,
      previousAutonomy: enabled ? state.autonomy : state.previousAutonomy,
    })
    record(enabled ? 'KILL_SWITCH_ON' : 'KILL_SWITCH_OFF', enabled ? 'Every incident dropped to L0.' : 'Previous autonomy restored.')
  }

  return (
    <div className="console-app">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <a className="brand" href="/#/overview"><span className="brand-mark" aria-hidden="true" />CHA-BAGAN OPS AI</a>
        <span className="environment">Kolapata Pay · prod-mesh · fixture replay</span>
        <span className="topbar-clock">{'02:12 BST'}</span>
        <a className="system-status" href="#/health"><span className={`status-dot status-dot--${healthTone}`} />API {state.apiInstances}/2 · worker {state.workerUp ? 'ok' : 'down'}</a>
        <div className="level-control" role="group" aria-label="Autonomy level">
          {[0, 1, 2, 3].map((level) => <button key={level} type="button" aria-pressed={state.autonomy === level} disabled={state.killSwitch && level > 0} onClick={() => setLevel(level)}>L{level}</button>)}
        </div>
        <Button variant={state.killSwitch ? 'danger' : 'secondary'} onClick={toggleKill}>{state.killSwitch ? 'Kill switch on' : 'Kill switch'}</Button>
        <label className="sr-only" htmlFor="active-role">Active role</label>
        <select id="active-role" className="role-select" value={state.role} onChange={(event) => changeRole(event.target.value as typeof state.role)}>
          {ROLES.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}
        </select>
      </header>

      <div className="console-layout">
        <aside className="sidebar" aria-label="Console navigation">
          <div className="sidebar-intro"><p>Operator console</p><Chip tone="lime">FIXTURE REPLAY</Chip></div>
          <nav aria-label="Primary navigation">
            {groups.map(({ group, items }) => <section key={group} className="nav-group" aria-label={group}>
              <p className="nav-heading">{group}</p>
              {items.map((item) => <a key={item.key} className="nav-link" href={item.path} aria-current={isActive(path, item.path) ? 'page' : undefined}>
                <span>{item.label}</span>{item.tag && <span className="nav-tag">{item.tag}</span>}
                {item.key === 'incidents' && <span className="nav-count">3</span>}
                {item.key === 'approvals' && state.approval === 'pending' && <span className="nav-count nav-count--warn">1</span>}
              </a>)}
            </section>)}
          </nav>
          <footer className="sidebar-footer">
            <p>Every person, service and record in this fixture is fictional.</p>
            <Button onClick={reset}>Reset demo</Button>
            <a href="/">← Back to landing</a>
          </footer>
        </aside>

        <div className="console-main">
          <div className="mobile-nav" aria-label="Primary navigation">
            {NAVIGATION.map((item) => <a key={item.key} href={item.path} aria-current={isActive(path, item.path) ? 'page' : undefined}>{item.label}</a>)}
          </div>
          <div className="console-meta">
            <span>Edge objective <strong className="metric">{fmtPct(state.objective / 100, 1)}</strong> over 30 days</span>
            <span>Times in Asia/Dhaka (UTC+06:00) · fixture data, not live</span>
          </div>
          {(state.killSwitch || readOnly || !state.telemetryA || !state.telemetryB || !state.workerUp || state.reasoning === 'fault' || storageWarning) && (
            <div className="banner-stack" aria-live="polite">
              {state.killSwitch && <p className="banner banner--danger"><strong>KILL SWITCH · L0</strong> Every incident is in observe-only mode.</p>}
              {readOnly && <p className="banner banner--danger"><strong>READ ONLY · 503</strong> Both telemetry paths are down; writes are blocked.</p>}
              {!readOnly && (!state.telemetryA || !state.telemetryB) && <p className="banner banner--warn"><strong>TELEMETRY FAILOVER</strong> Reads use the remaining path.</p>}
              {!state.workerUp && <p className="banner banner--warn"><strong>WORKER DOWN</strong> Approved execution waits in the outbox.</p>}
              {state.reasoning === 'fault' && <p className="banner banner--warn"><strong>REASONING FALLBACK</strong> Rules continue attribution from evidence.</p>}
              {storageWarning && <p className="banner banner--warn"><strong>LOCAL STORAGE</strong> Demo changes could not be saved in this browser.</p>}
            </div>
          )}
          {feedback && <p className="feedback" role="status">{feedback}</p>}
          <main id="main" className="main-content" tabIndex={-1}>{children}</main>
        </div>
      </div>
    </div>
  )
}
