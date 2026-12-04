import { useEffect, useRef, useState } from 'react'
import { SCENARIOS, type ScenarioItem } from './scenarios'
import './styles.css'

type AutonomyKey = 'L0' | 'L1' | 'L2' | 'L3'

const NAV_LINKS: { href: string; label: string }[] = [
  { href: '#problem', label: 'Problem' },
  { href: '#chain', label: 'Chain' },
  { href: '#decisions', label: 'Decisions' },
  { href: '#ai', label: 'Agent' },
  { href: '#scenarios', label: 'Scenarios' },
  { href: '#architecture', label: 'Architecture' },
  { href: '#roles', label: 'Roles' },
]

const AUTONOMY_LEVELS: { key: AutonomyKey; tag: string; desc: string; defaultFor: string }[] = [
  {
    key: 'L0',
    tag: 'L0 · Observe',
    desc: 'Read telemetry and explain only. No proposals or writes.',
    defaultFor: 'Kill switch on',
  },
  {
    key: 'L1',
    tag: 'L1 · Suggest',
    desc: 'Propose attributions and plans; a human confirms each one.',
    defaultFor: 'Default · R11 Git PR',
  },
  {
    key: 'L2',
    tag: 'L2 · Act with approval',
    desc: 'Execute only after a named human approves the exact action and arguments.',
    defaultFor: 'Non-idempotent / human targets',
  },
  {
    key: 'L3',
    tag: 'L3 · Act within guardrails',
    desc: 'Execute idempotent, reversible, allowlisted actions, then report.',
    defaultFor: 'Retry / refresh / route circuit-break',
  },
]

const TYPED_TOOLS = [
  'query_metrics',
  'query_logs',
  'get_trace',
  'list_changes',
  'propose_attribution',
  'propose_plan',
  'open_revert_pr',
]

const PATTERNS = [
  'Pipes and Filters',
  'Strategy + Specification',
  'Chain of Responsibility',
  'State',
  'Command + Saga',
  'Transactional Outbox',
  'Event Sourcing + CQRS',
  'Anti-Corruption Layer',
  'Circuit Breaker, Bulkhead, Retry Budget',
  'Observer / Domain Events',
]

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="25" height="25" rx="7" stroke="var(--lime-400)" strokeWidth="1.5" />
      <circle cx="9" cy="10" r="2.25" stroke="var(--lime-400)" strokeWidth="1.5" />
      <circle cx="19" cy="10" r="2.25" stroke="var(--lime-400)" strokeWidth="1.5" />
      <circle cx="14" cy="19" r="2.25" stroke="var(--text)" strokeWidth="1.5" />
      <path
        d="M11 10H17M10.2 12L12.8 17M17.8 12L15.2 17"
        stroke="var(--lime-400)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function RefusalCross() {
  return (
    <span className="refusal-icon" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </span>
  )
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null)
  const navToggleRef = useRef<HTMLButtonElement>(null)
  const scenariosRef = useRef<HTMLElement>(null)
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const switchTimerRef = useRef<number | null>(null)

  const [isScrolled, setIsScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeLevel, setActiveLevel] = useState<AutonomyKey>('L1')
  const [activeScenarioId, setActiveScenarioId] = useState('A')
  const [isSwitching, setIsSwitching] = useState(false)

  const activeScenario: ScenarioItem =
    SCENARIOS.find((item) => item.id === activeScenarioId) ?? SCENARIOS[0]
  const activeLevelObj = AUTONOMY_LEVELS.find((lvl) => lvl.key === activeLevel) ?? AUTONOMY_LEVELS[1]

  useEffect(() => {
    document.documentElement.classList.add('is-landing')
    return () => {
      document.documentElement.classList.remove('is-landing')
    }
  }, [])

  useEffect(() => {
    const syncNav = () => setIsScrolled(window.scrollY > 12)
    syncNav()
    window.addEventListener('scroll', syncNav, { passive: true })
    return () => window.removeEventListener('scroll', syncNav)
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        navToggleRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const revealEls = Array.from(root.querySelectorAll<HTMLElement>('.reveal'))
    if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
      revealEls.forEach((el) => el.classList.add('is-visible'))
    } else {
      const revealObserver = new IntersectionObserver(
        (entries, observer) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible')
              observer.unobserve(entry.target)
            }
          })
        },
        { threshold: 0.12, rootMargin: '0px 0px -32px 0px' },
      )
      revealEls.forEach((el) => revealObserver.observe(el))
      return () => revealObserver.disconnect()
    }
  }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const counterEls = Array.from(root.querySelectorAll<HTMLElement>('[data-counter]'))
    if (counterEls.length === 0) return

    const rafIds: number[] = []
    const animateCounter = (el: HTMLElement) => {
      const target = Number.parseFloat(el.dataset.counter ?? '0')
      const decimals = Number.parseInt(el.dataset.decimals ?? '0', 10)
      const suffix = el.dataset.suffix ?? ''
      const format = (val: number) => `${val.toFixed(decimals)}${suffix}`

      if (prefersReducedMotion()) {
        el.textContent = format(target)
        return
      }

      const duration = 650
      const start = performance.now()
      const tick = (now: number) => {
        const progress = Math.min((now - start) / duration, 1)
        const eased = 1 - Math.pow(1 - progress, 3)
        el.textContent = format(target * eased)
        if (progress < 1) {
          rafIds.push(requestAnimationFrame(tick))
        } else {
          el.textContent = format(target)
        }
      }
      rafIds.push(requestAnimationFrame(tick))
    }

    if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
      counterEls.forEach(animateCounter)
      return () => rafIds.forEach(cancelAnimationFrame)
    }

    const counterObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            animateCounter(entry.target as HTMLElement)
            observer.unobserve(entry.target)
          }
        })
      },
      { threshold: 0.35 },
    )
    counterEls.forEach((el) => counterObserver.observe(el))

    return () => {
      counterObserver.disconnect()
      rafIds.forEach(cancelAnimationFrame)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current)
      }
    }
  }, [])

  const selectScenario = (id: string, focusTab = false) => {
    if (focusTab) {
      tabRefs.current[id]?.focus()
    }
    if (id === activeScenarioId) return

    if (prefersReducedMotion()) {
      setActiveScenarioId(id)
      return
    }

    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current)
    }
    setIsSwitching(true)
    switchTimerRef.current = window.setTimeout(() => {
      setActiveScenarioId(id)
      setIsSwitching(false)
    }, 75)
  }

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % SCENARIOS.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + SCENARIOS.length) % SCENARIOS.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = SCENARIOS.length - 1
    }
    if (nextIndex >= 0) {
      event.preventDefault()
      selectScenario(SCENARIOS[nextIndex].id, true)
    }
  }

  const handleSeeRefusal = () => {
    selectScenario('F', false)
    scenariosRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    })
  }

  const baselineScenarios = SCENARIOS.filter((item) => item.group === 'baseline')
  const advancedScenarios = SCENARIOS.filter((item) => item.group === 'advanced')

  return (
    <div className="landing-root" ref={rootRef}>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>

      <header className={`nav${isScrolled ? ' is-scrolled' : ''}`}>
        <div className="container nav__inner">
          <a className="brand" href="#top" aria-label="CHA-BAGAN OPS AI home">
            <BrandMark />
            <span>CHA-BAGAN OPS AI</span>
          </a>

          <nav className="nav__links" aria-label="Primary">
            {NAV_LINKS.map((link) => (
              <a key={link.href} className="nav__link" href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>

          <div className="nav__actions">
            <a className="btn btn-primary btn-sm nav__cta-desktop" href="#/incidents">
              Live demo
            </a>
            <button
              ref={navToggleRef}
              type="button"
              className="nav__toggle"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path
                  d="M3 5.5H17M3 10H17M3 14.5H17"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <div className={`mobile-menu${menuOpen ? ' is-open' : ''}`} id="mobile-menu" hidden={!menuOpen}>
          <nav className="mobile-menu__list" aria-label="Mobile">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                className="mobile-menu__link"
                href={link.href}
                onClick={() => setMenuOpen(false)}
              >
                {link.label}
              </a>
            ))}
          </nav>
          <a className="btn btn-primary" href="#/incidents" onClick={() => setMenuOpen(false)}>
            Live demo
          </a>
        </div>
      </header>

      <main id="main">
        {/* 1. HERO */}
        <section className="section section--hero glow-bg" id="top" aria-labelledby="hero-title">
          <div className="container">
            <div className="hero__header">
              <p className="label">AI Builders Hackathon 2026 · Metropolitan University, Sylhet</p>
              <h1 className="display-1" id="hero-title">
                The <span className="accent"><em>sardar</em></span> of your service mesh.
              </h1>
              <p className="lead">
                In a Sylhet <em>cha bagan</em>, the sardar runs daily work while the owner makes
                big calls. CHA-BAGAN OPS AI watches your mesh, checks if the SLO is burning, names
                the exact config field, and waits when a human owns the outcome.
              </p>
              <div className="actions-row">
                <a className="btn btn-primary" href="#chain">
                  See how it works
                </a>
                <a className="btn btn-ghost" href="#problem">
                  Read the 02:01 story
                </a>
              </div>
            </div>

            <div className="telemetry reveal" aria-label="Live incident telemetry summary for Scenario A">
              <div className="telemetry__head">
                <div className="telemetry__status">
                  <span className="dot dot--bad dot--live" aria-hidden="true" />
                  <span>INCIDENT · LIVE · SEV-1</span>
                </div>
                <span className="mono small">2026-12-03 02:05:00+06:00 (BST)</span>
              </div>

              <div className="telemetry__body">
                <div className="telemetry__metrics">
                  <div className="metric-box">
                    <span className="metric-box__label">User-visible SLI (gateway-edge)</span>
                    <span className="metric-box__val">
                      <span data-counter="85.8" data-decimals="1" data-suffix="%">
                        85.8%
                      </span>
                    </span>
                    <span className="metric-box__sub">SLO 99.9% (30d) · 25,740 / 30,000 ok</span>
                  </div>

                  <div className="metric-box">
                    <span className="metric-box__label">Reported error rate</span>
                    <span className="metric-box__val metric-box__val--bad">
                      <span data-counter="14.2" data-decimals="1" data-suffix="%">
                        14.2%
                      </span>
                    </span>
                    <span className="metric-box__sub">4,260 × 503 UO on payments-api</span>
                  </div>

                  <div className="metric-box">
                    <span className="metric-box__label">Burn rate (5m window)</span>
                    <span className="metric-box__val metric-box__val--lime">
                      <span data-counter="142" data-decimals="0" data-suffix="×">
                        142×
                      </span>
                    </span>
                    <span className="metric-box__sub">Tier 1 PAGE ≥ 14.4× · 11.8× 1h</span>
                  </div>

                  <div className="metric-box">
                    <span className="metric-box__label">Error budget left</span>
                    <span className="metric-box__val">
                      <span data-counter="98.36" data-decimals="2" data-suffix="%">
                        98.36%
                      </span>
                    </span>
                    <span className="metric-box__sub">1.64% spent in 5 min · ~7% in 22 min</span>
                  </div>
                </div>

                <figure className="telemetry__chart">
                  <figcaption className="telemetry__chart-head">
                    <span className="mono small">Burn rate vs Tier 1 page threshold</span>
                    <span className="chip chip--bad">PAGE 14.4× breached</span>
                  </figcaption>
                  <svg
                    className="burn-svg"
                    viewBox="0 0 420 148"
                    role="img"
                    aria-label="Line chart showing burn rate staying near 1x until 02:01 BST, then rising sharply above the dashed 14.4x page threshold to 142x by 02:05 BST."
                  >
                    <line
                      x1="12"
                      y1="96"
                      x2="408"
                      y2="96"
                      stroke="var(--border-strong)"
                      strokeWidth="1"
                      strokeDasharray="5 5"
                    />
                    <text
                      x="14"
                      y="88"
                      fill="var(--muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize="11"
                    >
                      PAGE 14.4×
                    </text>
                    <path
                      d="M12 132 L110 131 L185 130 L215 118 L255 72 L310 38 L402 18"
                      fill="none"
                      stroke="var(--lime-400)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="215" cy="118" r="3.5" fill="var(--warn)" />
                    <circle cx="402" cy="18" r="4.5" fill="var(--danger)" />
                    <text
                      x="222"
                      y="124"
                      fill="var(--muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize="10"
                    >
                      02:01 BST
                    </text>
                    <text
                      x="342"
                      y="15"
                      fill="var(--lime-400)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize="11"
                    >
                      142×
                    </text>
                  </svg>
                  <div className="telemetry__chart-head">
                    <span className="mono small">01:55 BST</span>
                    <span className="mono small">02:01 BST (sync)</span>
                    <span className="mono small">02:05 BST</span>
                  </div>
                </figure>
              </div>

              <div className="telemetry__attr">
                <div className="telemetry__attr-main">
                  <span className="mono">DestinationRule/ledger-service</span>
                  <span className="mono small">maxConnections 200 → 20</span>
                  <span className="mono small">http1MaxPendingRequests 1024 → 10</span>
                  <span className="mono small">commit a41f9c2 · 02:01 BST</span>
                </div>
                <div className="telemetry__attr-chips">
                  <span className="chip chip--lime">
                    <span className="dot dot--ok" aria-hidden="true" />
                    <span>R2 · attributed</span>
                  </span>
                  <span className="chip chip--warn">
                    <span className="dot dot--warn" aria-hidden="true" />
                    <span>R4 · awaiting human</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. THE PROBLEM */}
        <section className="section" id="problem" aria-labelledby="problem-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">01 — The problem</p>
              <h2 className="display-2" id="problem-title">
                A 02:01 commit lands. Four minutes later, you're paged.
              </h2>
              <p className="lead">
                You open the dashboard at 02:05 BST. It reports payments-api returning 503s at
                14.2%. All six pods are Running and every probe is green. You restart it, then
                scale to twelve. Nothing moves.
              </p>
            </div>

            <div className="problem-grid">
              <ol className="timeline reveal">
                <li className="timeline__item">
                  <span className="timeline__dot timeline__dot--lime" aria-hidden="true" />
                  <span className="timeline__time">02:01 BST — Commit a41f9c2 merges</span>
                  <h3 className="h3">Pool for ledger-service drops 200 → 20</h3>
                  <p className="body">
                    A sync in <span className="mono">infra/mesh</span> drops{' '}
                    <span className="mono">ledger-service</span>{' '}
                    <span className="mono">maxConnections</span> from 200 to 20 and{' '}
                    <span className="mono">http1MaxPendingRequests</span> from 1024 to 10.
                  </p>
                </li>

                <li className="timeline__item">
                  <span className="timeline__dot timeline__dot--bad" aria-hidden="true" />
                  <span className="timeline__time timeline__time--bad">
                    02:05 BST — Your pager fires
                  </span>
                  <h3 className="h3">503s at 14.2%, all 6 pods Running</h3>
                  <p className="body">
                    Prometheus reports <span className="mono">payments-api</span> at 14.2% errors
                    over five minutes. Every readiness probe stays green on all six pods.
                  </p>
                </li>

                <li className="timeline__item">
                  <span className="timeline__dot timeline__dot--bad" aria-hidden="true" />
                  <span className="timeline__time timeline__time--bad">
                    02:05–02:27 BST — Two wrong fixes
                  </span>
                  <h3 className="h3">Restarted, then scaled to 12 replicas</h3>
                  <p className="body">
                    You restart <span className="mono">payments-api</span>, then scale it to 12
                    replicas. The error rate holds steady while 22 minutes of budget vanish.
                  </p>
                </li>

                <li className="timeline__item">
                  <span className="timeline__dot timeline__dot--lime" aria-hidden="true" />
                  <span className="timeline__time">Verdict</span>
                  <h3 className="h3">You restarted the victim, not the cause.</h3>
                  <p className="body">
                    <span className="mono">payments-api</span> was healthy. Sidecars rejected
                    connections to <span className="mono">ledger-service</span> with{' '}
                    <span className="mono">upstream_cx_overflow</span> and{' '}
                    <span className="mono">503 UO</span> from one edited YAML field.
                  </p>
                </li>
              </ol>

              <aside className="card card--static reveal" aria-labelledby="missed-title">
                <h3 className="h3" id="missed-title">
                  What the dashboard missed
                </h3>
                <p className="small">
                  Your team does not lack data. You lack a system that decides which signal is
                  authoritative, which service broke, and whether acting is safe.
                </p>

                <div className="stat-trio">
                  <div>
                    <span className="stat-trio__val">22 min</span>
                    <span className="stat-trio__lbl">wasted (~7% budget)</span>
                  </div>
                  <div>
                    <span className="stat-trio__val">1 field</span>
                    <span className="stat-trio__lbl">in infra/mesh YAML</span>
                  </div>
                  <div>
                    <span className="stat-trio__val">4 min</span>
                    <span className="stat-trio__lbl">commit to 503 onset</span>
                  </div>
                </div>

                <dl className="kv-list">
                  <div className="kv-row">
                    <dt>Prometheus</dt>
                    <dd>payments-api 14.2% (5m)</dd>
                  </div>
                  <div className="kv-row">
                    <dt>Loki</dt>
                    <dd>unstructured proxy JSON</dd>
                  </div>
                  <div className="kv-row">
                    <dt>OpenTelemetry</dt>
                    <dd>503 on ledger client span</dd>
                  </div>
                  <div className="kv-row">
                    <dt>Envoy mesh</dt>
                    <dd>upstream_cx_overflow · UO</dd>
                  </div>
                </dl>
              </aside>
            </div>
          </div>
        </section>

        {/* 3. THE CHAIN */}
        <section className="section band" id="chain" aria-labelledby="chain-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">02 — The chain</p>
              <h2 className="display-2" id="chain-title">
                Eight steps from raw telemetry to verified recovery.
              </h2>
              <p className="lead">
                Every incident runs through eight typed pipeline stages. Any stage can stop early
                and tell you why instead of guessing a fix.
              </p>
            </div>

            <div className="stage-grid">
              <article className="card stage-card reveal">
                <span className="stage-card__num">01</span>
                <h3 className="h3">Collect</h3>
                <p className="small">
                  Ingest metrics, logs and traces through one OpenTelemetry Collector with tail
                  sampling that keeps every error trace.
                </p>
                <div className="card__foot">
                  <span className="chip">R7</span>
                </div>
              </article>

              <article className="card stage-card reveal">
                <span className="stage-card__num">02</span>
                <h3 className="h3">Observe</h3>
                <p className="small">
                  Evaluate 72 hours of 1-minute counters across four burn tiers, latency SLIs and
                  per-merchant SLIs with visible exclusions.
                </p>
                <div className="card__foot">
                  <span className="chip">R1</span>
                  <span className="chip">R8</span>
                </div>
              </article>

              <article className="card stage-card reveal">
                <span className="stage-card__num">03</span>
                <h3 className="h3">Correlate</h3>
                <p className="small">
                  Query PromQL, LogQL and TraceQL, join spans by trace_id and exemplars, and report
                  every missing link as a gap.
                </p>
                <div className="card__foot">
                  <span className="chip">R9</span>
                </div>
              </article>

              <article className="card stage-card card--lime reveal">
                <span className="stage-card__num">04</span>
                <h3 className="h3">Attribute</h3>
                <p className="small">
                  Classify 5xx and 429 failures by response_flags and reporter across four change
                  sources, ranked by mechanism over recency.
                </p>
                <div className="card__foot">
                  <span className="chip">R2</span>
                  <span className="chip">R10</span>
                </div>
              </article>

              <article className="card stage-card reveal">
                <span className="stage-card__num">05</span>
                <h3 className="h3">Decide</h3>
                <p className="small">
                  Measure real blast radius, separate internal retries from user errors, set
                  severity, and build a safety-tagged recovery ladder.
                </p>
                <div className="card__foot">
                  <span className="chip">R3</span>
                  <span className="chip">R4</span>
                </div>
              </article>

              <article className="card stage-card reveal">
                <span className="stage-card__num">06</span>
                <h3 className="h3">Remediate</h3>
                <p className="small">
                  Run fixes as a Git Saga: safety chain, revert PR, human approval and CI, sync
                  check, and reverse compensations.
                </p>
                <div className="card__foot">
                  <span className="chip">R11</span>
                </div>
              </article>

              <article className="card stage-card reveal">
                <span className="stage-card__num">07</span>
                <h3 className="h3">Verify</h3>
                <p className="small">
                  Track cause removed and symptom resolved separately with a hold window so
                  metastable retry storms never close prematurely.
                </p>
                <div className="card__foot">
                  <span className="chip">R12</span>
                </div>
              </article>

              <article className="card stage-card reveal">
                <span className="stage-card__num">08</span>
                <h3 className="h3">Learn</h3>
                <p className="small">
                  Score attribution precision and abstentions, draft a post-incident timeline, and
                  feed your past corrections into future incidents.
                </p>
                <div className="card__foot">
                  <span className="chip">R14</span>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 4. THREE DECISIONS */}
        <section className="section" id="decisions" aria-labelledby="decisions-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">03 — Three decisions</p>
              <h2 className="display-2" id="decisions-title">
                Three calls you make before touching a single pod.
              </h2>
              <p className="lead">
                Dashboards show one error rate. Your on-call team has to split that number into two
                readings before anyone restarts or reverts anything.
              </p>
            </div>

            <div className="decisions-list">
              <article className="decision-panel reveal">
                <div className="decision-panel__head">
                  <h3 className="h3">D1 · Is the SLO actually burning?</h3>
                  <span className="chip">Observe · R1, R8</span>
                </div>
                <div className="decision-panel__split">
                  <div className="decision-col decision-col--naive">
                    <span className="decision-tag decision-tag--bad">The naive reading</span>
                    <p className="body">
                      The 5-minute panel reads 14.2% errors. Wake the on-call engineer immediately.
                    </p>
                    <p className="mono small">raw: 4,260 / 30,000 = 14.2% · single 5m window</p>
                  </div>
                  <div className="decision-col decision-col--honest">
                    <span className="decision-tag decision-tag--lime">The honest reading</span>
                    <p className="body">
                      Canary traffic is excluded at <span className="mono">gateway-edge</span>,
                      leaving 0.07% stable errors (0.7× burn inside 99.9%). Two burn windows filter
                      short spikes.
                    </p>
                    <p className="mono small">0.136 × 1.0 + 0.864 × 0.007 = 0.142 · edge burn 0.7×</p>
                  </div>
                </div>
              </article>

              <article className="decision-panel reveal">
                <div className="decision-panel__head">
                  <h3 className="h3">D2 · Is the failing service broken?</h3>
                  <span className="chip">Attribute · R2, R10</span>
                </div>
                <div className="decision-panel__split">
                  <div className="decision-col decision-col--naive">
                    <span className="decision-tag decision-tag--bad">The naive reading</span>
                    <p className="body">
                      <span className="mono">payments-api</span> is returning 503s, so restart or
                      scale <span className="mono">payments-api</span> right now.
                    </p>
                    <p className="mono small">caller span status: 503 · pods 6/6 Running</p>
                  </div>
                  <div className="decision-col decision-col--honest">
                    <span className="decision-tag decision-tag--lime">The honest reading</span>
                    <p className="body">
                      <span className="mono">payments-api</span> is healthy. Flag{' '}
                      <span className="mono">UO</span> and{' '}
                      <span className="mono">upstream_cx_overflow</span> point to{' '}
                      <span className="mono">DestinationRule/ledger-service</span>. Naming a
                      service alone is never a cause.
                    </p>
                    <p className="mono small">object + field + previous → current + commit a41f9c2</p>
                  </div>
                </div>
              </article>

              <article className="decision-panel reveal">
                <div className="decision-panel__head">
                  <h3 className="h3">D3 · Auto-fix or human owns it?</h3>
                  <span className="chip">Decide · R4, R11</span>
                </div>
                <div className="decision-panel__split">
                  <div className="decision-col decision-col--naive">
                    <span className="decision-tag decision-tag--bad">The naive reading</span>
                    <p className="body">
                      The old YAML value sits in Git. Auto-revert the pool limit now.
                    </p>
                    <p className="mono small">out-of-band patch → self-heal reverts in 30s</p>
                  </div>
                  <div className="decision-col decision-col--honest">
                    <span className="decision-tag decision-tag--lime">The honest reading</span>
                    <p className="body">
                      A limit of 20 may be a human emergency fix, or Argo CD self-heal will revert
                      in 30s. The platform proposes and waits.
                    </p>
                    <p className="mono small">human &lt; 30 min or self-heal active → 409 ESCALATED</p>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 5. THE AGENT */}
        <section className="section band" id="ai" aria-labelledby="ai-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">04 — The agent</p>
              <h2 className="display-2" id="ai-title">
                AI reads the messy evidence. Deterministic code makes the rules.
              </h2>
              <p className="lead">
                The model handles four ambiguous reading tasks behind the{' '}
                <span className="mono">Reasoning</span> port. It never calculates burn rates, never
                overrides safety gates, and works inside L0–L3 autonomy.
              </p>
            </div>

            <div className="grid-2">
              <article className="card reveal">
                <span className="mono accent">01 · Unstructured logs</span>
                <h3 className="h3">Decode unstructured proxy JSON logs</h3>
                <p className="small">
                  Reads proxy log lines and <span className="mono">RESPONSE_FLAGS</span> to separate
                  connection-pool overflow (<span className="mono">UO</span>), host ejection (
                  <span className="mono">UH</span>), deadline (<span className="mono">UT</span>),
                  and rate-limit shedding (<span className="mono">RL</span>).
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">02 · Diff &amp; commit intent</span>
                <h3 className="h3">Check whether a commit was intentional</h3>
                <p className="small">
                  Reads the diff, commit message, author and timing together so it never mistakes a
                  deliberate <span className="mono">EMERGENCY-</span> mitigation for a typo.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">03 · Dependency graph</span>
                <h3 className="h3">Separate lookalike service names by path</h3>
                <p className="small">
                  Traces the dependency graph so <span className="mono">fx-rates-service</span> on
                  your edge path is never confused with{' '}
                  <span className="mono">fx-rates-cache</span> behind an internal consumer.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">04 · Calibrated narrative</span>
                <h3 className="h3">Say "I don't know" with missing gaps</h3>
                <p className="small">
                  Writes plain-English explanations listing what is confirmed, what is inferred, and
                  which telemetry gaps forced <span className="mono">NEEDS_REVIEW</span>.
                </p>
              </article>
            </div>

            <div className="agent-block reveal">
              <div className="agent-block__head">
                <div>
                  <p className="label">R15 · Bounded agent loop</p>
                  <h3 className="h3">A bounded agent, not a chatbot</h3>
                </div>
                <span className="chip chip--lime">Active: {activeLevelObj.tag}</span>
              </div>

              <div className="levels-list" role="group" aria-label="Agent autonomy levels L0 to L3">
                {AUTONOMY_LEVELS.map((lvl) => {
                  const isActive = lvl.key === activeLevel
                  return (
                    <button
                      key={lvl.key}
                      type="button"
                      className={`level${isActive ? ' level--active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => setActiveLevel(lvl.key)}
                    >
                      <span className="level__tag">{lvl.tag}</span>
                      <span className="level__desc">{lvl.desc}</span>
                      <span className="level__default">{lvl.defaultFor}</span>
                    </button>
                  )
                })}
              </div>

              <div className="tools-row" aria-label="Allowlisted typed tools">
                <span className="mono small">Typed tools only:</span>
                {TYPED_TOOLS.map((tool) => (
                  <span key={tool} className="chip">
                    {tool}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 6. GUARDRAILS */}
        <section className="section" id="guardrails" aria-labelledby="guardrails-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">05 — Guardrails</p>
              <h2 className="display-2" id="guardrails-title">
                The platform proposes. The human decides.
              </h2>
              <p className="lead">
                No bot should silently undo your teammate's hotfix or fight your GitOps controller.
                Unsafe actions stop with HTTP 409 and keep the incident state intact.
              </p>
            </div>

            <div className="refusal-grid">
              <div className="refusal-card reveal">
                <RefusalCross />
                <div>
                  <h3 className="h3">Recent human change</h3>
                  <p className="small">
                    Any target edited within 30 minutes by an identified human principal stops with
                    author, age and <span className="mono">HUMAN_CHANGE_RECENT</span>.
                  </p>
                </div>
              </div>

              <div className="refusal-card reveal">
                <RefusalCross />
                <div>
                  <h3 className="h3">Declared emergency pattern</h3>
                  <p className="small">
                    Commits matching <span className="mono">EMERGENCY-</span> are treated as
                    deliberate mitigations and never auto-reverted while you stabilize traffic.
                  </p>
                </div>
              </div>

              <div className="refusal-card reveal">
                <RefusalCross />
                <div>
                  <h3 className="h3">Self-healing controller conflict</h3>
                  <p className="small">
                    When Argo CD or Flux self-heal owns the path and reverts edits in 30s, the
                    platform refuses and escalates.
                  </p>
                </div>
              </div>

              <div className="refusal-card reveal">
                <RefusalCross />
                <div>
                  <h3 className="h3">Irreversible cluster actions</h3>
                  <p className="small">
                    Namespace deletion, forced rollout restarts, and credential revocation always
                    stay blocked until a named human approves.
                  </p>
                </div>
              </div>
            </div>

            <button type="button" className="btn btn-primary" onClick={handleSeeRefusal}>
              See a refusal happen
            </button>
          </div>
        </section>

        {/* 6b. GUARDRAIL LAYERS */}
        <section className="section band" id="guardrail-layers" aria-labelledby="layers-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">05 — Guardrails · five layers</p>
              <h2 className="display-2" id="layers-title">
                Guardrails are code outside the model. Prompts are not guardrails.
              </h2>
              <p className="lead">
                Five code boundaries wrap the agent loop so malformed JSON, invented trace IDs,
                prompt injections and infinite loops fail safely outside the LLM.
              </p>
            </div>

            <div className="layers-grid">
              <article className="layer reveal">
                <span className="layer__tag">INPUT</span>
                <h3 className="h3">Untrusted text</h3>
                <p className="small">
                  Logs, commit messages, PR bodies and spans stay data. Injected commands are
                  flagged as evidence and never followed.
                </p>
              </article>

              <article className="layer reveal">
                <span className="layer__tag">TOOL</span>
                <h3 className="h3">Allowlist and schema</h3>
                <p className="small">
                  Only typed read and PR tools run, each validated by JSON schema with dry-run and
                  idempotency keys. Zero shell writes.
                </p>
              </article>

              <article className="layer reveal">
                <span className="layer__tag">OUTPUT</span>
                <h3 className="h3">Verified evidence IDs</h3>
                <p className="small">
                  Outputs must match JSON schema. Invented metric or span IDs and made-up confidence
                  numbers are rejected immediately.
                </p>
              </article>

              <article className="layer reveal">
                <span className="layer__tag">POLICY</span>
                <h3 className="h3">Eight-guard safety chain</h3>
                <p className="small">
                  Code guards run before any write. The model can never override a refusal or raise
                  its own autonomy level.
                </p>
              </article>

              <article className="layer reveal">
                <span className="layer__tag">BUDGET</span>
                <h3 className="h3">Step and loop caps</h3>
                <p className="small">
                  Hard caps limit steps, tool calls, tokens and wall-clock time. Repeated plans
                  trigger loop shutdown and human escalation.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* 7. SCENARIOS A-R */}
        <section className="section" id="scenarios" ref={scenariosRef} aria-labelledby="scenarios-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">06 — Scenarios</p>
              <h2 className="display-2" id="scenarios-title">
                Eighteen ways the mesh breaks. Pick one to inspect.
              </h2>
              <p className="lead">
                Select any letter from A to R below. Baseline cases A–H run on 2026-12-03
                02:00–02:05 BST at 100 req/s; I–R test blind spots, storms, injections and faulty
                models.
              </p>
            </div>

            <div className="scenarios-controls reveal">
              <div className="tab-group">
                <span className="tab-group__label">
                  Baseline set · Part I (2026-12-03 02:00–02:05 BST · 100 req/s)
                </span>
                <div className="tab-list" role="tablist" aria-label="Baseline scenarios A through H">
                  {baselineScenarios.map((scenario) => {
                    const index = SCENARIOS.findIndex((s) => s.id === scenario.id)
                    const selected = scenario.id === activeScenarioId
                    return (
                      <button
                        key={scenario.id}
                        ref={(el) => {
                          tabRefs.current[scenario.id] = el
                        }}
                        type="button"
                        id={`tab-${scenario.id}`}
                        className={`tab${selected ? ' tab--active' : ''}`}
                        role="tab"
                        aria-selected={selected}
                        aria-controls="scenario-panel"
                        aria-label={`Scenario ${scenario.id}: ${scenario.title}`}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => selectScenario(scenario.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, index)}
                      >
                        {scenario.id}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="tab-group">
                <span className="tab-group__label">Advanced set · Part II</span>
                <div className="tab-list" role="tablist" aria-label="Advanced scenarios I through R">
                  {advancedScenarios.map((scenario) => {
                    const index = SCENARIOS.findIndex((s) => s.id === scenario.id)
                    const selected = scenario.id === activeScenarioId
                    return (
                      <button
                        key={scenario.id}
                        ref={(el) => {
                          tabRefs.current[scenario.id] = el
                        }}
                        type="button"
                        id={`tab-${scenario.id}`}
                        className={`tab${selected ? ' tab--active' : ''}`}
                        role="tab"
                        aria-selected={selected}
                        aria-controls="scenario-panel"
                        aria-label={`Scenario ${scenario.id}: ${scenario.title}`}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => selectScenario(scenario.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, index)}
                      >
                        {scenario.id}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            <div
              className={`scenario-panel reveal${isSwitching ? ' is-switching' : ''}`}
              id="scenario-panel"
              role="tabpanel"
              aria-live="polite"
              aria-labelledby={`tab-${activeScenario.id}`}
            >
              <div className="scenario-panel__left">
                <div className="telemetry__attr-chips">
                  <span className="chip chip--lime">
                    Scenario {activeScenario.id} ·{' '}
                    {activeScenario.group === 'baseline' ? 'Part I' : 'Part II'}
                  </span>
                  <span className="chip">{activeScenario.reqs}</span>
                </div>
                <h3 className="h3">{activeScenario.title}</h3>
                <p className="body">{activeScenario.desc}</p>
                <div className="scenario-outcome">
                  <span className="scenario-outcome__lbl">What the platform does</span>
                  <p className="small">{activeScenario.outcome}</p>
                </div>
              </div>

              <div className="scenario-panel__right">
                <span className="mono small">{activeScenario.window}</span>
                <dl className="kv-list">
                  {activeScenario.metrics.map((metric) => (
                    <div key={metric.label} className="kv-row">
                      <dt>{metric.label}</dt>
                      <dd>{metric.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </section>

        {/* 7b. ARCHITECTURE */}
        <section className="section band" id="architecture" aria-labelledby="arch-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">07 — Architecture</p>
              <h2 className="display-2" id="arch-title">
                Lose a server, lose nothing. Core logic never leaks.
              </h2>
              <p className="lead">
                Domain rules sit inside a framework-free hexagonal core. At least two API instances
                and a separate worker share one outbox so mid-incident failures lose zero state.
              </p>
            </div>

            <div className="grid-2">
              <article className="card reveal">
                <span className="mono accent">Ports &amp; Adapters</span>
                <h3 className="h3">The core owns the ports</h3>
                <p className="small">
                  SLO math, attribution, safety chain and guardrails import zero web, DB or LLM
                  SDKs. Architecture tests block leaks at build time.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">Chain of Responsibility</span>
                <h3 className="h3">Eight guards gate every action</h3>
                <p className="small">
                  Human recency, emergency, self-heal, sync window, idempotency, blast radius,
                  autonomy and approval run in order. Refusals name the exact guard.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">Command + Saga</span>
                <h3 className="h3">GitOps fixes run as Sagas</h3>
                <p className="small">
                  Remediation runs through revert PR, CI and sync verification with an idempotency
                  key and reverse compensations if a step fails.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">High availability · R17</span>
                <h3 className="h3">Two instances, shared outbox</h3>
                <p className="small">
                  Two API servers behind a load balancer and an independent worker share idempotency
                  keys and outbox state across restarts.
                </p>
              </article>
            </div>

            <div className="patterns-row reveal" aria-label="Mandatory design patterns">
              <span className="mono small">Enforced patterns:</span>
              {PATTERNS.map((pattern) => (
                <span key={pattern} className="chip">
                  {pattern}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* 8. ROLES */}
        <section className="section" id="roles" aria-labelledby="roles-title">
          <div className="container">
            <div className="section-head reveal">
              <p className="label">08 — Who sees what</p>
              <h2 className="display-2" id="roles-title">
                One screen per role. Same truth.
              </h2>
              <p className="lead">
                Every person in the incident channel sees the answer they need from the same
                persisted observations, attributions and audit log.
              </p>
            </div>

            <div className="grid-4">
              <article className="card reveal">
                <span className="mono accent">Role 01</span>
                <h3 className="h3">SRE on call</h3>
                <p className="small">
                  You see what is burning, which dependency broke, what action is safe, and what the
                  platform already handled at 02:05.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">Role 02</span>
                <h3 className="h3">Platform engineer</h3>
                <p className="small">
                  You get the exact object, field and commit diff, plus proof the proposed PR will
                  not fight Argo CD or Flux.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">Role 03</span>
                <h3 className="h3">Service owner</h3>
                <p className="small">
                  You inspect every metric, log line and trace span linking or exonerating your
                  service before confirming or overriding attribution.
                </p>
              </article>

              <article className="card reveal">
                <span className="mono accent">Role 04</span>
                <h3 className="h3">Engineering manager</h3>
                <p className="small">
                  You track remaining 30-day error budget, which incidents burned it, and severity
                  grounded in user impact rather than alert volume.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* 9. FINAL CTA */}
        <section className="section" id="demo" aria-labelledby="demo-title">
          <div className="container">
            <div className="cta-card glow-bg reveal">
              <p className="label">Live demonstration</p>
              <h2 className="display-2" id="demo-title">
                Watch it decide — then watch it refuse.
              </h2>
              <p className="lead">
                Watch a config commit land, see burn rate computed across two windows with
                exclusions shown, trace the fault to one DestinationRule field — and watch the
                platform refuse to act because a human made that change minutes ago.
              </p>
              <div className="actions-row">
                <a className="btn btn-primary" href="#/incidents">
                  Run the scenarios
                </a>
                <a className="btn btn-ghost" href="#chain">
                  Review the chain
                </a>
              </div>
              <p className="mono small">
                24-hour build window · Local execution accepted · English interface, Bangla optional
                ·{' '}
                <a className="cta-console-link" href="#/incidents">
                  Open operator console
                </a>
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* 10. FOOTER */}
      <footer className="footer">
        <div className="container">
          <div className="footer__grid">
            <div className="footer__brand">
              <a className="brand" href="#top" aria-label="CHA-BAGAN OPS AI top">
                <BrandMark />
                <span>CHA-BAGAN OPS AI</span>
              </a>
              <p className="small">The sardar of your service mesh.</p>
              <p className="mono small">
                Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn
              </p>
            </div>

            <div>
              <p className="footer__col-title">Sections</p>
              <ul className="footer__links">
                <li>
                  <a className="footer__link" href="#problem">
                    Problem
                  </a>
                </li>
                <li>
                  <a className="footer__link" href="#chain">
                    Chain
                  </a>
                </li>
                <li>
                  <a className="footer__link" href="#decisions">
                    Decisions
                  </a>
                </li>
                <li>
                  <a className="footer__link" href="#ai">
                    Agent
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <p className="footer__col-title">More</p>
              <ul className="footer__links">
                <li>
                  <a className="footer__link" href="#guardrails">
                    Guardrails
                  </a>
                </li>
                <li>
                  <a className="footer__link" href="#scenarios">
                    Scenarios
                  </a>
                </li>
                <li>
                  <a className="footer__link" href="#architecture">
                    Architecture
                  </a>
                </li>
                <li>
                  <a className="footer__link" href="#roles">
                    Roles
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <p className="footer__col-title">About</p>
              <p className="small">
                Metropolitan University Inter-University AI Builders Hackathon 2026 · MU CSE Fest ·
                4–5 December 2026, Sylhet.
              </p>
              <p className="small">
                Kolapata Pay and every person, service, configuration and record in this project are
                fictional.
              </p>
            </div>
          </div>

          <div className="footer__bottom">
            <span className="small">© 2026 CHA-BAGAN OPS AI team</span>
            <span className="mono small">All times BST (UTC+6)</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

export default LandingPage
