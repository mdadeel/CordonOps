import { useEffect, useRef, useState } from 'react'
import { SCENARIOS, type ScenarioItem } from './scenarios'
import './styles.css'

type AutonomyKey = 'L0' | 'L1' | 'L2' | 'L3'

const NAV_LINKS: { href: string; label: string }[] = [
  { href: '#problem', label: 'Problem' },
  { href: '#chain', label: 'Pipeline' },
  { href: '#decisions', label: 'Decisions' },
  { href: '#ai', label: 'Agent' },
  { href: '#guardrails', label: 'Guardrails' },
  { href: '#scenarios', label: 'Scenarios' },
  { href: '#architecture', label: 'Architecture' },
]

const WORKSPACE_ROUTES: { href: string; label: string; desc: string }[] = [
  { href: '#/incidents', label: 'Incident Queue', desc: 'Replay A–R & inspect active SEV-1/2s' },
  { href: '#/approvals', label: 'Approvals', desc: 'Review & authorize pending remediations' },
  { href: '#/budget', label: 'Error Budget', desc: '30-day SLO burn & service directory' },
  { href: '#/scorecard', label: 'Scorecard', desc: 'Acceptance parity & R13/R14 calibration' },
]

const PROBLEM_TIMELINE: {
  time: string
  title: string
  body: string
  tone: 'info' | 'critical'
}[] = [
  {
    time: '02:01 BST · Commit a41f9c2',
    title: 'Pool for ledger-service drops 200 → 20',
    body: 'A sync in infra/mesh drops ledger-service maxConnections from 200 to 20 and http1MaxPendingRequests from 1024 to 10.',
    tone: 'info',
  },
  {
    time: '02:05 BST · Pager fires',
    title: '503s at 14.2%, all 6 pods Running',
    body: 'Prometheus reports payments-api at 14.2% errors over five minutes. Every readiness probe stays green on all six pods.',
    tone: 'critical',
  },
  {
    time: '02:05–02:27 BST · Two wrong fixes',
    title: 'Restarted, then scaled to 12 replicas',
    body: 'On-call restarts payments-api, then scales it to 12 replicas. The error rate holds steady while 22 minutes of budget vanish.',
    tone: 'critical',
  },
  {
    time: 'Verdict',
    title: 'You restarted the victim, not the cause.',
    body: 'payments-api was healthy. Sidecars rejected connections to ledger-service with upstream_cx_overflow and 503 UO from one edited YAML field.',
    tone: 'info',
  },
]

const MISSED_TELEMETRY: { source: string; reading: string }[] = [
  { source: 'Prometheus', reading: 'payments-api 14.2% (5m)' },
  { source: 'Loki', reading: 'unstructured proxy JSON' },
  { source: 'OpenTelemetry', reading: '503 on ledger client span' },
  { source: 'Envoy mesh', reading: 'upstream_cx_overflow · UO' },
]

const PIPELINE_STAGES: {
  num: string
  title: string
  desc: string
  reqs: string[]
  highlight?: boolean
}[] = [
  {
    num: '01',
    title: 'Collect',
    desc: 'Ingest metrics, logs and traces through one OpenTelemetry Collector with tail sampling that keeps every error trace.',
    reqs: ['R7'],
  },
  {
    num: '02',
    title: 'Observe',
    desc: 'Evaluate 72 hours of 1-minute counters across four burn tiers, latency SLIs and per-merchant SLIs with visible exclusions.',
    reqs: ['R1', 'R8'],
  },
  {
    num: '03',
    title: 'Correlate',
    desc: 'Query PromQL, LogQL and TraceQL, join spans by trace_id and exemplars, and report every missing link as a gap.',
    reqs: ['R9'],
  },
  {
    num: '04',
    title: 'Attribute',
    desc: 'Classify 5xx and 429 failures by response_flags and reporter across four change sources, ranked by mechanism over recency.',
    reqs: ['R2', 'R10'],
    highlight: true,
  },
  {
    num: '05',
    title: 'Decide',
    desc: 'Measure real blast radius, separate internal retries from user errors, set severity, and build a safety-tagged recovery ladder.',
    reqs: ['R3', 'R4'],
  },
  {
    num: '06',
    title: 'Remediate',
    desc: 'Run fixes as a Git Saga: safety chain, revert PR, human approval and CI, sync check, and reverse compensations.',
    reqs: ['R11'],
  },
  {
    num: '07',
    title: 'Verify',
    desc: 'Track cause removed and symptom resolved separately with a hold window so metastable retry storms never close prematurely.',
    reqs: ['R12'],
  },
  {
    num: '08',
    title: 'Learn',
    desc: 'Track attribution completeness and abstentions (without claiming ground-truth accuracy), draft a post-incident timeline, and reuse operator corrections.',
    reqs: ['R14'],
  },
]

const DECISIONS: {
  id: string
  title: string
  tag: string
  naiveText: string
  naiveMeta: string
  honestText: string
  honestMeta: string
}[] = [
  {
    id: 'D1',
    title: 'D1 · Is the SLO actually burning?',
    tag: 'Observe · R1, R8',
    naiveText: 'The 5-minute panel reads 14.2% errors. Wake the on-call engineer immediately.',
    naiveMeta: 'raw: 4,260 / 30,000 = 14.2% · single 5m window',
    honestText:
      'Canary traffic is excluded at gateway-edge, leaving 0.07% stable errors (0.7× burn inside 99.9%). Two burn windows filter short spikes.',
    honestMeta: '0.136 × 1.0 + 0.864 × 0.007 = 0.142 · edge burn 0.7×',
  },
  {
    id: 'D2',
    title: 'D2 · Is the failing service broken?',
    tag: 'Attribute · R2, R10',
    naiveText: 'payments-api is returning 503s, so restart or scale payments-api right now.',
    naiveMeta: 'caller span status: 503 · pods 6/6 Running',
    honestText:
      'payments-api is healthy. Flag UO and upstream_cx_overflow point to DestinationRule/ledger-service. Naming a service alone is never a cause.',
    honestMeta: 'object + field + previous → current + commit a41f9c2',
  },
  {
    id: 'D3',
    title: 'D3 · Auto-fix or human owns it?',
    tag: 'Decide · R4, R11',
    naiveText: 'The old YAML value sits in Git. Auto-revert the pool limit now.',
    naiveMeta: 'out-of-band patch → self-heal reverts in 30s',
    honestText:
      'A limit of 20 may be a human emergency fix, or Argo CD self-heal will revert in 30s. The platform proposes and waits.',
    honestMeta: 'human < 30 min or self-heal active → 409 ESCALATED',
  },
]

const AGENT_TASKS: { num: string; title: string; desc: string }[] = [
  {
    num: '01 · Unstructured logs',
    title: 'Decode unstructured proxy JSON logs',
    desc: 'Reads proxy log lines and RESPONSE_FLAGS to separate connection-pool overflow (UO), host ejection (UH), deadline (UT), and rate-limit shedding (RL).',
  },
  {
    num: '02 · Diff & commit intent',
    title: 'Check whether a commit was intentional',
    desc: 'Reads the diff, commit message, author and timing together so it never mistakes a deliberate EMERGENCY- mitigation for a typo.',
  },
  {
    num: '03 · Dependency graph',
    title: 'Separate lookalike service names by path',
    desc: 'Traces the dependency graph so fx-rates-service on the edge path is never confused with fx-rates-cache behind an internal consumer.',
  },
  {
    num: '04 · Calibrated narrative',
    title: 'Say "I don\'t know" with missing gaps',
    desc: 'Writes plain-English explanations listing what is confirmed, what is inferred, and which telemetry gaps forced NEEDS_REVIEW.',
  },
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

const REFUSAL_CASES: { title: string; desc: string }[] = [
  {
    title: 'Recent human change',
    desc: 'Any target edited within 30 minutes by an identified human principal stops with author, age and HUMAN_CHANGE_RECENT.',
  },
  {
    title: 'Declared emergency pattern',
    desc: 'Commits matching EMERGENCY- are treated as deliberate mitigations and never auto-reverted while traffic stabilizes.',
  },
  {
    title: 'Self-healing controller conflict',
    desc: 'When Argo CD or Flux self-heal owns the path and reverts edits in 30s, the platform refuses and escalates.',
  },
  {
    title: 'Irreversible cluster actions',
    desc: 'Namespace deletion, forced rollout restarts, and credential revocation always stay blocked until a named human approves.',
  },
]

const GUARDRAIL_LAYERS: { tag: string; title: string; desc: string }[] = [
  {
    tag: 'INPUT',
    title: 'Untrusted text',
    desc: 'Logs, commit messages, PR bodies and spans stay data. Injected commands are flagged as evidence and never followed.',
  },
  {
    tag: 'TOOL',
    title: 'Allowlist and schema',
    desc: 'Only typed read and PR tools run, each validated by JSON schema with dry-run and idempotency keys. Zero shell writes.',
  },
  {
    tag: 'OUTPUT',
    title: 'Verified evidence IDs',
    desc: 'Outputs must match JSON schema. Invented metric or span IDs and made-up confidence numbers are rejected immediately.',
  },
  {
    tag: 'POLICY',
    title: 'Safety guard chain',
    desc: 'Code guards run before any write. The model can never override a refusal or raise its own autonomy level.',
  },
  {
    tag: 'BUDGET',
    title: 'Step and loop caps',
    desc: 'Hard caps limit steps, tool calls, tokens and wall-clock time. Repeated plans trigger loop shutdown and human escalation.',
  },
]

const ARCHITECTURE_CARDS: { tag: string; title: string; desc: string }[] = [
  {
    tag: 'Ports & Adapters',
    title: 'The core owns the ports',
    desc: 'SLO math, attribution, safety chain and guardrails import zero web, DB or LLM SDKs. Architecture tests block leaks at build time.',
  },
  {
    tag: 'Chain of Responsibility',
    title: 'Code guards gate every action',
    desc: 'Human recency, emergency, self-heal, sync window, idempotency, blast radius, autonomy and approval run in order. Refusals name the exact guard.',
  },
  {
    tag: 'Command + Saga',
    title: 'GitOps fixes run as Sagas',
    desc: 'Remediation runs through revert PR, CI and sync verification with an idempotency key and reverse compensations if a step fails.',
  },
  {
    tag: 'High availability · R17',
    title: 'Two instances, shared outbox',
    desc: 'Two API servers behind a load balancer and an independent worker share idempotency keys and outbox state across restarts.',
  },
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

const ROLES: { num: string; title: string; desc: string }[] = [
  {
    num: 'Role 01',
    title: 'SRE on call',
    desc: 'See what is burning, which dependency broke, what action is safe, and what the platform already handled at 02:05.',
  },
  {
    num: 'Role 02',
    title: 'Platform engineer',
    desc: 'Get the exact object, field and commit diff, plus proof the proposed PR will not fight Argo CD or Flux.',
  },
  {
    num: 'Role 03',
    title: 'Service owner',
    desc: 'Inspect every metric, log line and trace span linking or exonerating your service before confirming or overriding attribution.',
  },
  {
    num: 'Role 04',
    title: 'Engineering manager',
    desc: 'Track remaining 30-day error budget, which incidents burned it, and severity grounded in user impact rather than alert volume.',
  },
]

function BrandMark() {
  return (
    <svg className="h-6 w-6 shrink-0" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="25" height="25" rx="6" fill="#EFF6FF" stroke="#2563EB" strokeWidth="1.5" />
      <circle cx="9" cy="10" r="2.25" stroke="#2563EB" strokeWidth="1.5" />
      <circle cx="19" cy="10" r="2.25" stroke="#2563EB" strokeWidth="1.5" />
      <circle cx="14" cy="19" r="2.25" stroke="#172033" strokeWidth="1.5" />
      <path
        d="M11 10H17M10.2 12L12.8 17M17.8 12L15.2 17"
        stroke="#2563EB"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function SectionEyebrow({ children }: { children: string }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">{children}</p>
  )
}

export function LandingPage() {
  const navToggleRef = useRef<HTMLButtonElement>(null)
  const scenariosRef = useRef<HTMLElement>(null)
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const [menuOpen, setMenuOpen] = useState(false)
  const [activeLevel, setActiveLevel] = useState<AutonomyKey>('L1')
  const [activeScenarioId, setActiveScenarioId] = useState('A')

  const activeScenario: ScenarioItem =
    SCENARIOS.find((item) => item.id === activeScenarioId) ?? SCENARIOS[0]
  const activeLevelObj = AUTONOMY_LEVELS.find((lvl) => lvl.key === activeLevel) ?? AUTONOMY_LEVELS[1]

  const baselineScenarios = SCENARIOS.filter((item) => item.group === 'baseline')
  const advancedScenarios = SCENARIOS.filter((item) => item.group === 'advanced')

  useEffect(() => {
    document.documentElement.classList.add('is-landing')
    return () => {
      document.documentElement.classList.remove('is-landing')
    }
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

  const selectScenario = (id: string, focusTab = false) => {
    if (focusTab) {
      tabRefs.current[id]?.focus()
    }
    setActiveScenarioId(id)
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
    setActiveScenarioId('F')
    scenariosRef.current?.scrollIntoView({ behavior: 'auto' })
  }

  return (
    <div className="landing-root text-sm text-[#172033] antialiased">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-[#2563EB] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* TOP NAVIGATION */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 md:px-6">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-[#172033]"
            aria-label="CHA-BAGAN OPS AI home"
          >
            <BrandMark />
            <span>CHA-BAGAN OPS AI</span>
            <span className="hidden rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#64748B] sm:inline">
              SRE Control Plane
            </span>
          </a>

          <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#172033]"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <a
              href="#/scorecard"
              className="hidden rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#172033] hover:bg-[#F8FAFC] sm:inline-flex"
            >
              Scorecard
            </a>
            <a
              href="#/incidents"
              className="inline-flex min-h-9 items-center rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Open Console →
            </a>
            <button
              ref={navToggleRef}
              type="button"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-[#E2E8F0] bg-white text-[#172033] hover:bg-[#F8FAFC] lg:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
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

        {menuOpen && (
          <div id="mobile-menu" className="border-t border-[#E2E8F0] bg-white px-4 py-3 lg:hidden">
            <nav className="grid grid-cols-2 gap-1" aria-label="Mobile">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-[#172033] hover:bg-[#F8FAFC]"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="mt-3 flex flex-col gap-2 border-t border-[#E2E8F0] pt-3 sm:hidden">
              <a
                href="#/scorecard"
                onClick={() => setMenuOpen(false)}
                className="flex min-h-11 items-center justify-center rounded-md border border-[#E2E8F0] bg-white text-sm font-medium text-[#172033]"
              >
                Scorecard
              </a>
            </div>
          </div>
        )}
      </header>

      <main id="main">
        {/* 1. HERO */}
        <section id="top" className="landing-section bg-[#F5F7FA] py-8 md:py-10" aria-labelledby="hero-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-xs font-medium text-[#64748B]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#2563EB]" aria-hidden="true" />
                <span>AI Builders Hackathon 2026 · Metropolitan University, Sylhet</span>
              </div>

              <h1
                id="hero-title"
                className="mt-4 text-3xl font-semibold tracking-tight text-[#172033] sm:text-5xl sm:leading-[1.08]"
              >
                The <span className="text-[#2563EB]">sardar</span> of your service mesh.
              </h1>

              <p className="mt-4 max-w-2xl text-base leading-relaxed text-[#64748B]">
                In a Sylhet <em className="not-italic font-medium text-[#172033]">cha bagan</em>, the sardar runs
                daily work while the owner makes big calls. CHA-BAGAN OPS AI watches your mesh, checks if the
                SLO is burning, names the exact config field, and waits when a human owns the outcome.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <a
                  href="#/incidents"
                  className="inline-flex min-h-11 items-center rounded-md bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  Open Operator Console →
                </a>
                <a
                  href="#scenarios"
                  className="inline-flex min-h-11 items-center rounded-md border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#172033] hover:bg-[#F8FAFC]"
                >
                  Inspect Scenarios A–R
                </a>
                <a
                  href="#problem"
                  className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-[#64748B] hover:text-[#172033]"
                >
                  Read the 02:01 story
                </a>
              </div>
            </div>

            {/* Live Scenario A Telemetry Card */}
            <div
              className="mt-10 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.05),0_8px_24px_rgba(15,23,42,0.04)]"
              aria-label="Live incident telemetry summary for Scenario A"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1.5 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-[#DC2626]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
                    INCIDENT · SEV-1
                  </span>
                  <span className="font-mono text-xs font-medium text-[#172033]">
                    Scenario A · Connection pool collapsed
                  </span>
                </div>
                <span className="font-mono text-xs text-[#64748B]">2026-12-03 02:05:00+06:00 (BST)</span>
              </div>

              <div className="grid grid-cols-1 gap-6 p-4 md:p-6 lg:grid-cols-12">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-7">
                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-xs font-medium text-[#64748B]">User-visible SLI (gateway-edge)</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#172033]">85.8%</p>
                    <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                      SLO 99.9% (30d) · 25,740 / 30,000 ok
                    </p>
                  </div>

                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-xs font-medium text-[#64748B]">Reported error rate</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#DC2626]">14.2%</p>
                    <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                      4,260 × 503 UO on payments-api
                    </p>
                  </div>

                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-xs font-medium text-[#64748B]">Burn rate (5m window)</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#2563EB]">142×</p>
                    <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                      Tier 1 PAGE ≥ 14.4× · 11.8× 1h
                    </p>
                  </div>

                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-xs font-medium text-[#64748B]">Error budget left</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#172033]">98.36%</p>
                    <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                      1.64% spent in 5 min · ~7% in 22 min
                    </p>
                  </div>
                </div>

                <figure className="flex flex-col justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 lg:col-span-5">
                  <figcaption className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium text-[#172033]">
                      Burn rate vs Tier 1 page threshold
                    </span>
                    <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#DC2626]">
                      PAGE 14.4× breached
                    </span>
                  </figcaption>
                  <svg
                    className="my-2 h-36 w-full"
                    viewBox="0 0 420 148"
                    role="img"
                    aria-label="Line chart showing burn rate staying near 1x until 02:01 BST, then rising sharply above the dashed 14.4x page threshold to 142x by 02:05 BST."
                  >
                    <line
                      x1="12"
                      y1="96"
                      x2="408"
                      y2="96"
                      stroke="#CBD5E1"
                      strokeWidth="1"
                      strokeDasharray="5 5"
                    />
                    <text x="14" y="88" fill="#64748B" fontFamily="ui-monospace, monospace" fontSize="11">
                      PAGE 14.4×
                    </text>
                    <path
                      d="M12 132 L110 131 L185 130 L215 118 L255 72 L310 38 L402 18"
                      fill="none"
                      stroke="#2563EB"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="215" cy="118" r="4" fill="#D97706" />
                    <circle cx="402" cy="18" r="4.5" fill="#DC2626" />
                    <text x="222" y="124" fill="#64748B" fontFamily="ui-monospace, monospace" fontSize="10">
                      02:01 BST
                    </text>
                    <text x="342" y="15" fill="#DC2626" fontFamily="ui-monospace, monospace" fontSize="11" fontWeight="600">
                      142×
                    </text>
                  </svg>
                  <div className="flex items-center justify-between font-mono text-[11px] text-[#64748B]">
                    <span>01:55 BST</span>
                    <span>02:01 BST (sync)</span>
                    <span>02:05 BST</span>
                  </div>
                </figure>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-[#172033]">
                  <span className="font-semibold">DestinationRule/ledger-service</span>
                  <span className="text-[#64748B]">maxConnections 200 → 20</span>
                  <span className="text-[#64748B]">http1MaxPendingRequests 1024 → 10</span>
                  <span className="text-[#64748B]">commit a41f9c2</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-medium text-[#059669]">
                    R2 · attributed
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-medium text-[#D97706]">
                    R4 · awaiting human
                  </span>
                </div>
              </div>
            </div>

            {/* Direct Workspace Entry Strip */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {WORKSPACE_ROUTES.map((route) => (
                <a
                  key={route.href}
                  href={route.href}
                  className="group flex items-center justify-between rounded-md border border-[#E2E8F0] bg-white px-4 py-3 hover:border-[#2563EB] hover:bg-[#F8FAFC]"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#172033] group-hover:text-[#2563EB]">
                      {route.label}
                    </p>
                    <p className="mt-0.5 text-xs text-[#64748B]">{route.desc}</p>
                  </div>
                  <span className="font-mono text-xs text-[#64748B] group-hover:text-[#2563EB]" aria-hidden="true">
                    →
                  </span>
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* 2. THE PROBLEM */}
        <section id="problem" className="landing-section border-t border-[#E2E8F0] bg-white py-10 md:py-12" aria-labelledby="problem-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>01 — The problem</SectionEyebrow>
              <h2 id="problem-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                A 02:01 commit lands. Four minutes later, you're paged.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                You open the dashboard at 02:05 BST. It reports <code className="font-mono text-xs text-[#172033]">payments-api</code> returning
                503s at 14.2%. All six pods are Running and every probe is green. You restart it, then scale to
                twelve. Nothing moves.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
              <ol className="space-y-4 lg:col-span-7">
                {PROBLEM_TIMELINE.map((item) => (
                  <li
                    key={item.time}
                    className="relative rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 pl-10"
                  >
                    <span
                      className={`absolute left-4 top-5 h-2.5 w-2.5 rounded-full ${
                        item.tone === 'critical' ? 'bg-[#DC2626]' : 'bg-[#2563EB]'
                      }`}
                      aria-hidden="true"
                    />
                    <p
                      className={`font-mono text-xs font-medium ${
                        item.tone === 'critical' ? 'text-[#DC2626]' : 'text-[#2563EB]'
                      }`}
                    >
                      {item.time}
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-[#172033]">{item.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-[#64748B]">{item.body}</p>
                  </li>
                ))}
              </ol>

              <aside
                className="flex flex-col justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-5 lg:col-span-5"
                aria-labelledby="missed-title"
              >
                <div>
                  <h3 id="missed-title" className="text-base font-semibold text-[#172033]">
                    What the dashboard missed
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
                    Your team does not lack data. You lack a system that decides which signal is
                    authoritative, which service broke, and whether acting is safe.
                  </p>

                  <div className="mt-5 grid grid-cols-3 gap-3">
                    <div className="rounded-md border border-[#E2E8F0] bg-white p-3">
                      <p className="font-mono text-lg font-semibold text-[#172033]">22 min</p>
                      <p className="mt-0.5 text-[11px] text-[#64748B]">wasted (~7% budget)</p>
                    </div>
                    <div className="rounded-md border border-[#E2E8F0] bg-white p-3">
                      <p className="font-mono text-lg font-semibold text-[#172033]">1 field</p>
                      <p className="mt-0.5 text-[11px] text-[#64748B]">in infra/mesh YAML</p>
                    </div>
                    <div className="rounded-md border border-[#E2E8F0] bg-white p-3">
                      <p className="font-mono text-lg font-semibold text-[#172033]">4 min</p>
                      <p className="mt-0.5 text-[11px] text-[#64748B]">commit to 503 onset</p>
                    </div>
                  </div>
                </div>

                <dl className="mt-6 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] bg-white">
                  {MISSED_TELEMETRY.map((row) => (
                    <div key={row.source} className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs">
                      <dt className="font-medium text-[#64748B]">{row.source}</dt>
                      <dd className="font-mono text-[#172033]">{row.reading}</dd>
                    </div>
                  ))}
                </dl>
              </aside>
            </div>
          </div>
        </section>

        {/* 3. THE PIPELINE */}
        <section id="chain" className="landing-section border-t border-[#E2E8F0] bg-[#F5F7FA] py-10 md:py-12" aria-labelledby="chain-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>02 — The pipeline</SectionEyebrow>
              <h2 id="chain-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                Eight steps from raw telemetry to verified recovery.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                Every incident runs through eight typed pipeline stages. Any stage can stop early and tell
                you why instead of guessing a fix.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {PIPELINE_STAGES.map((stage) => (
                <article
                  key={stage.num}
                  className={`flex flex-col justify-between rounded-lg border bg-white p-4 ${
                    stage.highlight ? 'border-[#2563EB] ring-1 ring-[#2563EB]/20' : 'border-[#E2E8F0]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-[#2563EB]">{stage.num}</span>
                      <div className="flex gap-1">
                        {stage.reqs.map((req) => (
                          <span
                            key={req}
                            className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#64748B]"
                          >
                            {req}
                          </span>
                        ))}
                      </div>
                    </div>
                    <h3 className="mt-3 text-base font-semibold text-[#172033]">{stage.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{stage.desc}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 4. THREE DECISIONS */}
        <section id="decisions" className="landing-section border-t border-[#E2E8F0] bg-white py-10 md:py-12" aria-labelledby="decisions-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>03 — Three decisions</SectionEyebrow>
              <h2 id="decisions-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                Three calls you make before touching a single pod.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                Dashboards show one error rate. Your on-call team has to split that number into two
                readings before anyone restarts or reverts anything.
              </p>
            </div>

            <div className="mt-8 space-y-4">
              {DECISIONS.map((d) => (
                <article key={d.id} className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                    <h3 className="text-sm font-semibold text-[#172033]">{d.title}</h3>
                    <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-[#64748B]">
                      {d.tag}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] md:grid-cols-2 md:divide-x md:divide-y-0">
                    <div className="bg-red-50/40 p-4">
                      <span className="inline-block rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-[#DC2626]">
                        The naive reading
                      </span>
                      <p className="mt-2 text-sm text-[#172033]">{d.naiveText}</p>
                      <p className="mt-2 font-mono text-xs text-[#64748B]">{d.naiveMeta}</p>
                    </div>
                    <div className="bg-emerald-50/40 p-4">
                      <span className="inline-block rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#059669]">
                        The honest reading
                      </span>
                      <p className="mt-2 text-sm text-[#172033]">{d.honestText}</p>
                      <p className="mt-2 font-mono text-xs text-[#64748B]">{d.honestMeta}</p>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 5. THE AGENT */}
        <section id="ai" className="landing-section border-t border-[#E2E8F0] bg-[#F5F7FA] py-10 md:py-12" aria-labelledby="ai-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>04 — The agent</SectionEyebrow>
              <h2 id="ai-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                AI reads the messy evidence. Deterministic code makes the rules.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                The model handles four ambiguous reading tasks behind the{' '}
                <code className="font-mono text-xs text-[#172033]">Reasoning</code> port. It never calculates burn
                rates, never overrides safety gates, and works inside L0–L3 autonomy.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
              {AGENT_TASKS.map((task) => (
                <article key={task.num} className="rounded-lg border border-[#E2E8F0] bg-white p-5">
                  <span className="font-mono text-xs font-semibold text-[#2563EB]">{task.num}</span>
                  <h3 className="mt-2 text-base font-semibold text-[#172033]">{task.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#64748B]">{task.desc}</p>
                </article>
              ))}
            </div>

            {/* R15 Bounded Agent Loop Interactive */}
            <div className="mt-6 rounded-lg border border-[#E2E8F0] bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
                    R15 · Bounded agent loop
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-[#172033]">
                    A bounded agent, not a chatbot
                  </h3>
                </div>
                <span className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono text-xs font-semibold text-[#2563EB]">
                  Active: {activeLevelObj.tag}
                </span>
              </div>

              <div
                className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
                role="group"
                aria-label="Agent autonomy levels L0 to L3"
              >
                {AUTONOMY_LEVELS.map((lvl) => {
                  const isActive = lvl.key === activeLevel
                  return (
                    <button
                      key={lvl.key}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveLevel(lvl.key)}
                      className={`flex flex-col justify-between rounded-md border p-3.5 text-left ${
                        isActive
                          ? 'border-[#2563EB] bg-blue-50/50 ring-1 ring-[#2563EB]/25'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <span
                          className={`font-mono text-xs font-semibold ${
                            isActive ? 'text-[#2563EB]' : 'text-[#172033]'
                          }`}
                        >
                          {lvl.tag}
                        </span>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{lvl.desc}</p>
                      </div>
                      <p className="mt-3 font-mono text-[11px] font-medium text-[#172033]">
                        {lvl.defaultFor}
                      </p>
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-4" aria-label="Allowlisted typed tools">
                <span className="font-mono text-xs font-medium text-[#64748B]">Typed tools only:</span>
                {TYPED_TOOLS.map((tool) => (
                  <span
                    key={tool}
                    className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-xs text-[#172033]"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 6. GUARDRAILS */}
        <section id="guardrails" className="landing-section border-t border-[#E2E8F0] bg-white py-10 md:py-12" aria-labelledby="guardrails-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl">
                <SectionEyebrow>05 — Guardrails</SectionEyebrow>
                <h2 id="guardrails-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                  The platform proposes. The human decides.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                  No bot should silently undo your teammate's hotfix or fight your GitOps controller.
                  Unsafe actions stop with HTTP 409 and keep the incident state intact.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSeeRefusal}
                className="inline-flex min-h-10 items-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#172033] hover:border-[#2563EB] hover:text-[#2563EB]"
              >
                Jump to Scenario F refusal →
              </button>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
              {REFUSAL_CASES.map((item) => (
                <div key={item.title} className="flex items-start gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <span
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border border-red-200 bg-red-50 font-mono text-xs font-bold text-[#DC2626]"
                    aria-hidden="true"
                  >
                    ×
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-[#172033]">{item.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* 5 Guardrail Layers */}
            <div className="mt-10 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-5">
              <div className="max-w-2xl">
                <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#9333EA]">
                  Five guardrail layers · Code outside the model
                </p>
                <h3 className="mt-1 text-base font-semibold text-[#172033]">
                  Prompts are not guardrails. Five code boundaries wrap the agent loop.
                </h3>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {GUARDRAIL_LAYERS.map((layer) => (
                  <article key={layer.tag} className="rounded-md border border-[#E2E8F0] bg-white p-3.5">
                    <span className="rounded border border-purple-200 bg-purple-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#9333EA]">
                      {layer.tag}
                    </span>
                    <h4 className="mt-2 text-sm font-semibold text-[#172033]">{layer.title}</h4>
                    <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{layer.desc}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 7. SCENARIOS A-R */}
        <section
          id="scenarios"
          ref={scenariosRef}
          className="landing-section border-t border-[#E2E8F0] bg-[#F5F7FA] py-10 md:py-12"
          aria-labelledby="scenarios-title"
        >
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>06 — Scenarios A–R</SectionEyebrow>
              <h2 id="scenarios-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                Eighteen ways the mesh breaks. Pick one to inspect.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                Baseline cases A–H run on 2026-12-03 02:00–02:05 BST at 100 req/s; I–R test blind spots,
                storms, injections and faulty models.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                <span className="block font-mono text-xs font-medium text-[#64748B]">
                  Baseline set · Part I (A–H)
                </span>
                <div className="mt-2.5 flex flex-wrap gap-1.5" role="tablist" aria-label="Baseline scenarios A through H">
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
                        role="tab"
                        aria-selected={selected}
                        aria-controls="scenario-panel"
                        aria-label={`Scenario ${scenario.id}: ${scenario.title}`}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => selectScenario(scenario.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, index)}
                        className={`min-h-9 min-w-9 rounded-md border px-2.5 font-mono text-xs font-semibold ${
                          selected
                            ? 'border-[#2563EB] bg-[#2563EB] text-white'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#172033] hover:border-slate-300'
                        }`}
                      >
                        {scenario.id}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                <span className="block font-mono text-xs font-medium text-[#64748B]">
                  Advanced set · Part II (I–R)
                </span>
                <div className="mt-2.5 flex flex-wrap gap-1.5" role="tablist" aria-label="Advanced scenarios I through R">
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
                        role="tab"
                        aria-selected={selected}
                        aria-controls="scenario-panel"
                        aria-label={`Scenario ${scenario.id}: ${scenario.title}`}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => selectScenario(scenario.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, index)}
                        className={`min-h-9 min-w-9 rounded-md border px-2.5 font-mono text-xs font-semibold ${
                          selected
                            ? 'border-[#2563EB] bg-[#2563EB] text-white'
                            : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#172033] hover:border-slate-300'
                        }`}
                      >
                        {scenario.id}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Scenario Inspector Panel */}
            <div
              id="scenario-panel"
              role="tabpanel"
              aria-live="polite"
              aria-labelledby={`tab-${activeScenario.id}`}
              className="mt-4 grid grid-cols-1 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white lg:grid-cols-12"
            >
              <div className="flex flex-col justify-between p-5 lg:col-span-7">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-xs font-semibold text-[#2563EB]">
                      Scenario {activeScenario.id} · {activeScenario.group === 'baseline' ? 'Part I' : 'Part II'}
                    </span>
                    <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-xs text-[#64748B]">
                      {activeScenario.reqs}
                    </span>
                  </div>
                  <h3 className="mt-3 text-lg font-semibold text-[#172033]">{activeScenario.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{activeScenario.desc}</p>
                  <div className="mt-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <span className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2563EB]">
                      What the platform does
                    </span>
                    <p className="mt-1 text-xs leading-relaxed text-[#172033]">{activeScenario.outcome}</p>
                  </div>
                </div>
                <div className="mt-4 pt-2">
                  <a
                    href={`#/incidents?scenario=${encodeURIComponent(activeScenario.id)}`}
                    className="inline-flex items-center text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
                  >
                    Replay Scenario {activeScenario.id} in Operator Console →
                  </a>
                </div>
              </div>

              <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-5 lg:col-span-5 lg:border-l lg:border-t-0">
                <p className="font-mono text-xs text-[#64748B]">{activeScenario.window}</p>
                <dl className="mt-3 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] bg-white">
                  {activeScenario.metrics.map((metric) => (
                    <div key={metric.label} className="flex flex-col gap-0.5 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                      <dt className="text-xs text-[#64748B]">{metric.label}</dt>
                      <dd className="font-mono text-xs font-medium text-[#172033] sm:text-right">{metric.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </section>

        {/* 8. ARCHITECTURE */}
        <section id="architecture" className="landing-section border-t border-[#E2E8F0] bg-white py-10 md:py-12" aria-labelledby="arch-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>07 — Architecture</SectionEyebrow>
              <h2 id="arch-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                Lose a server, lose nothing. Core logic never leaks.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                Domain rules sit inside a framework-free hexagonal core. At least two API instances and a
                separate worker share one outbox so mid-incident failures lose zero state.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
              {ARCHITECTURE_CARDS.map((card) => (
                <article key={card.title} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-5">
                  <span className="font-mono text-xs font-semibold text-[#2563EB]">{card.tag}</span>
                  <h3 className="mt-2 text-base font-semibold text-[#172033]">{card.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#64748B]">{card.desc}</p>
                </article>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2" aria-label="Mandatory design patterns">
              <span className="font-mono text-xs font-medium text-[#64748B]">Enforced patterns:</span>
              {PATTERNS.map((pattern) => (
                <span
                  key={pattern}
                  className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono text-xs text-[#172033]"
                >
                  {pattern}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* 9. ROLES */}
        <section id="roles" className="landing-section border-t border-[#E2E8F0] bg-[#F5F7FA] py-10 md:py-12" aria-labelledby="roles-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="max-w-2xl">
              <SectionEyebrow>08 — Who sees what</SectionEyebrow>
              <h2 id="roles-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                One screen per role. Same truth.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#64748B] md:text-base">
                Every person in the incident channel sees the answer they need from the same persisted
                observations, attributions and audit log.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {ROLES.map((role) => (
                <article key={role.title} className="rounded-lg border border-[#E2E8F0] bg-white p-4">
                  <span className="font-mono text-xs font-semibold text-[#2563EB]">{role.num}</span>
                  <h3 className="mt-2 text-base font-semibold text-[#172033]">{role.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{role.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 10. FINAL CTA */}
        <section id="demo" className="landing-section border-t border-[#E2E8F0] bg-white py-10 md:py-12" aria-labelledby="demo-title">
          <div className="mx-auto max-w-7xl px-4 md:px-6">
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-6 md:p-10">
              <SectionEyebrow>Live demonstration</SectionEyebrow>
              <h2 id="demo-title" className="mt-2 text-2xl font-semibold tracking-tight text-[#172033] md:text-3xl">
                Watch it decide — then watch it refuse.
              </h2>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#64748B] md:text-base">
                Watch a config commit land, see burn rate computed across two windows with exclusions
                shown, trace the fault to one DestinationRule field — and watch the platform refuse to
                act because a human made that change minutes ago.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <a
                  href="#/incidents"
                  className="inline-flex min-h-11 items-center rounded-md bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  Run Scenarios in Console →
                </a>
                <a
                  href="#/approvals"
                  className="inline-flex min-h-11 items-center rounded-md border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#172033] hover:bg-[#F8FAFC]"
                >
                  Open Approvals Queue
                </a>
                <a
                  href="#/budget"
                  className="inline-flex min-h-11 items-center rounded-md border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#172033] hover:bg-[#F8FAFC]"
                >
                  View Error Budget
                </a>
              </div>
              <p className="mt-4 font-mono text-xs text-[#64748B]">
                24-hour build window · Local execution accepted · English interface, Bangla optional
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="border-t border-[#E2E8F0] bg-[#F5F7FA] py-10">
        <div className="mx-auto max-w-7xl px-4 md:px-6">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
            <div className="md:col-span-5">
              <a href="#top" className="inline-flex items-center gap-2 text-sm font-semibold text-[#172033]">
                <BrandMark />
                <span>CHA-BAGAN OPS AI</span>
              </a>
              <p className="mt-2 text-xs text-[#64748B]">The sardar of your service mesh.</p>
              <p className="mt-2 font-mono text-[11px] text-[#64748B]">
                Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn
              </p>
            </div>

            <div className="md:col-span-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#172033]">Sections</p>
              <ul className="mt-2.5 space-y-1.5 text-xs text-[#64748B]">
                <li><a href="#problem" className="hover:text-[#172033]">Problem</a></li>
                <li><a href="#chain" className="hover:text-[#172033]">Pipeline</a></li>
                <li><a href="#decisions" className="hover:text-[#172033]">Decisions</a></li>
                <li><a href="#ai" className="hover:text-[#172033]">Agent</a></li>
              </ul>
            </div>

            <div className="md:col-span-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#172033]">Console</p>
              <ul className="mt-2.5 space-y-1.5 text-xs text-[#64748B]">
                <li><a href="#/incidents" className="hover:text-[#172033]">Incidents</a></li>
                <li><a href="#/approvals" className="hover:text-[#172033]">Approvals</a></li>
                <li><a href="#/budget" className="hover:text-[#172033]">Error Budget</a></li>
                <li><a href="#/scorecard" className="hover:text-[#172033]">Scorecard</a></li>
              </ul>
            </div>

            <div className="md:col-span-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#172033]">About</p>
              <p className="mt-2.5 text-xs leading-relaxed text-[#64748B]">
                Metropolitan University Inter-University AI Builders Hackathon 2026 · MU CSE Fest ·
                4–5 December 2026, Sylhet.
              </p>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-6 text-xs text-[#64748B]">
            <span>© 2026 CHA-BAGAN OPS AI team</span>
            <span className="font-mono">All times BST (UTC+6)</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

export default LandingPage
