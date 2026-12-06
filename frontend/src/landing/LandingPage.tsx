import { Activity, ArrowRight, CheckCircle2, GitBranch, Lock, ShieldAlert, ShieldCheck, Sparkles, Terminal, Zap } from 'lucide-react'
import { useState } from 'react'
import { CordonLogo } from '../components/CordonLogo'
import { navigate } from '../lib/route'
import './styles.css'

const SAFETY_GUARDS = [
  {
    id: 'human_recency',
    step: '01',
    name: 'Human Recency',
    rule: 'Holds if a human pushed a change within the last 30m.',
    outcome: 'Prevents AI from reverting an active engineer hotfix.',
  },
  {
    id: 'emergency',
    step: '02',
    name: 'Emergency Commit',
    rule: 'Detects ^EMERGENCY- prefix in recent Git history.',
    outcome: 'Never auto-reverts an intentional emergency override.',
  },
  {
    id: 'self_heal',
    step: '03',
    name: 'Self-Heal Conflict',
    rule: 'Checks if Argo CD self-heal owns the target manifest.',
    outcome: 'Avoids GitOps reconcile wars; opens a PR instead.',
  },
  {
    id: 'sync_window',
    step: '04',
    name: 'Sync Window',
    rule: 'Verifies cluster is outside freeze or maintenance windows.',
    outcome: 'Defers non-critical changes until the window clears.',
  },
  {
    id: 'idempotency',
    step: '05',
    name: 'Idempotency',
    rule: 'Hashes action + target + incident key.',
    outcome: 'Guarantees duplicate retries never double-execute.',
  },
  {
    id: 'blast_radius',
    step: '06',
    name: 'Blast Radius',
    rule: 'Counts upstream callers & downstream dependencies.',
    outcome: 'Blocks wide-impact actions on edge-path services.',
  },
  {
    id: 'autonomy',
    step: '07',
    name: 'Autonomy Cap (L0–L3)',
    rule: 'Enforces per-action autonomy ceiling in agent.yaml.',
    outcome: 'L0 observes only; L1–L2 require explicit human sign-off.',
  },
  {
    id: 'approval',
    step: '08',
    name: 'Human Approval & Kill Switch',
    rule: 'Requires signed approval + checks global kill switch.',
    outcome: 'Final code-enforced gate before any cluster write.',
  },
]

const PILLARS = [
  {
    icon: Zap,
    tag: '01 · Deduplicate',
    title: 'Collapse alert storms before the agent runs',
    desc: 'Deterministic fingerprinting groups noisy Prometheus, Loki, Datadog, and PagerDuty alerts into correlated groups—cutting noise by up to 66.7%.',
    href: '/alerts',
    cta: 'Open Alert Feed',
  },
  {
    icon: GitBranch,
    tag: '02 · Investigate',
    title: 'Service topology & read-only diagnostics',
    desc: 'Trace upstream blast radius across your service mesh and run strictly read-only Kubernetes, Git history, and telemetry probes in one click.',
    href: '/topology',
    cta: 'Explore Topology',
  },
  {
    icon: ShieldCheck,
    tag: '03 · Contain',
    title: 'Code-enforced guardrails outside the LLM',
    desc: 'An 8-step Chain of Responsibility, token/step budgets, and a global kill switch ensure the AI can never ship an unapproved production change.',
    href: '/overview',
    cta: 'View Overview',
  },
]

export default function LandingPage() {
  const [activeGuardIdx, setActiveGuardIdx] = useState(7)
  const activeGuard = SAFETY_GUARDS[activeGuardIdx]

  return (
    <div id="top" className="min-h-screen bg-[#F8FAFC] text-[#09090B] antialiased">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 md:px-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-[#09090B]"
            aria-label="CordonOps home"
          >
            <CordonLogo size={28} />
            <span className="text-base font-bold tracking-tight">CordonOps</span>
          </a>

          <nav className="hidden items-center gap-6 text-sm font-medium text-[#475569] md:flex" aria-label="Primary">
            <a href="#pillars" className="hover:text-[#09090B]">Capabilities</a>
            <a href="#safety-chain" className="hover:text-[#09090B]">Safety Chain</a>
            <a href="#architecture" className="hover:text-[#09090B]">Architecture</a>
          </nav>

          <div className="flex items-center gap-2.5">
            <a
              href="#/incidents"
              onClick={(e) => {
                e.preventDefault()
                navigate('/incidents')
              }}
              className="hidden rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F1F5F9] sm:inline-flex"
            >
              Incident Queue
            </a>
            <a
              href="#/overview"
              onClick={(e) => {
                e.preventDefault()
                navigate('/overview')
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#09090B] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#27272A]"
            >
              Open Console
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="mx-auto max-w-7xl px-4 pb-16 pt-16 md:px-8 md:pt-24">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-xs font-medium text-[#475569] shadow-2xs">
                <span className="h-2 w-2 rounded-full bg-[#2563EB]" />
                Bounded AI SRE · Open Source (FastAPI + React 19)
              </div>

              <h1 className="text-4xl font-extrabold tracking-tight text-[#09090B] sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08]">
                Your AI SRE shouldn&apos;t touch prod without a seatbelt.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-[#475569] sm:text-lg">
                <strong className="font-semibold text-[#09090B]">CordonOps</strong> correlates noisy alert storms,
                pinpoints the exact SLO burn-rate root cause across your service mesh, and enforces an 8-step safety
                chain before any remediation ships.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#/overview"
                  onClick={(e) => {
                    e.preventDefault()
                    navigate('/overview')
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#09090B] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-transform hover:scale-[1.01] hover:bg-[#27272A]"
                >
                  Launch Live Console
                  <ArrowRight className="h-4 w-4" />
                </a>
                <a
                  href="#/topology"
                  onClick={(e) => {
                    e.preventDefault()
                    navigate('/topology')
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-5 py-3 text-sm font-semibold text-[#09090B] shadow-2xs hover:bg-[#F1F5F9]"
                >
                  <GitBranch className="h-4 w-4 text-[#2563EB]" />
                  Inspect Topology
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-3 text-xs text-[#64748B]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" /> 66.7% alert noise reduction
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-4 w-4 text-[#2563EB]" /> Code-enforced guardrails
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="h-4 w-4 text-[#09090B]" /> Read-only K8s &amp; Git probes
                </span>
              </div>
            </div>

            {/* Hero Bento Preview Card */}
            <div className="lg:col-span-6">
              <div className="rounded-3xl border border-[#E2E8F0] bg-white p-5 shadow-xl">
                <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-3 text-xs">
                  <div className="flex items-center gap-2">
                    <CordonLogo size={20} />
                    <span className="font-semibold text-[#09090B]">CordonOps Overview</span>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                    SLO 99.9% · API online
                  </span>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {/* Reliability Card */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#475569]">Service Reliability</span>
                      <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
                        -14.10 pts
                      </span>
                    </div>
                    <p className="mt-2 font-mono text-3xl font-extrabold tracking-tight text-[#09090B]">85.80%</p>
                    <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: '85.8%',
                          backgroundImage:
                            'repeating-linear-gradient(135deg, #2563eb 0px, #2563eb 6px, #60a5fa 6px, #60a5fa 12px)',
                        }}
                      />
                    </div>
                  </div>

                  {/* AI Spotlight Mini Card */}
                  <div
                    className="rounded-2xl p-4 text-white"
                    style={{
                      background:
                        'radial-gradient(circle at 85% 90%, rgba(251, 146, 60, 0.55), transparent 55%), linear-gradient(145deg, #0f172a 0%, #1e293b 100%)',
                    }}
                  >
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold">
                      <Sparkles className="h-2.5 w-2.5 text-amber-300" /> Pattern found
                    </span>
                    <p className="mt-2 font-mono text-3xl font-extrabold">142x</p>
                    <p className="mt-1 text-xs text-slate-200">
                      <span className="font-mono">DestinationRule/ledger-service</span>
                    </p>
                  </div>
                </div>

                {/* Safety Gate Status Strip */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-700" />
                    <span className="font-semibold text-amber-950">Safety Chain: HELD FOR HUMAN</span>
                  </div>
                  <span className="font-mono text-[11px] text-amber-900">8/8 guards evaluated · Kill switch OFF</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3 Pillars Section */}
        <section id="pillars" className="border-t border-[#E2E8F0] bg-white py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-widest text-[#2563EB]">Capabilities</p>
              <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-[#09090B]">
                Built from the best of modern AI SRE—with strict safety.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#475569]">
                CordonOps combines multi-source alert deduplication, interactive topology blast-radius mapping, and
                deterministic guardrails in one operator console.
              </p>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {PILLARS.map((p) => {
                const Icon = p.icon
                return (
                  <div
                    key={p.tag}
                    className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 transition-shadow hover:shadow-md"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-[#2563EB]">{p.tag}</span>
                        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white ring-1 ring-[#E2E8F0]">
                          <Icon className="h-4 w-4 text-[#09090B]" />
                        </span>
                      </div>
                      <h3 className="mt-4 text-lg font-bold text-[#09090B]">{p.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-[#475569]">{p.desc}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(p.href)}
                      className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#09090B] hover:text-[#2563EB]"
                    >
                      {p.cta} <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* Interactive 8-Step Safety Chain */}
        <section id="safety-chain" className="border-t border-[#E2E8F0] bg-[#F8FAFC] py-20">
          <div className="mx-auto max-w-7xl px-4 md:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#2563EB]">8-Step Safety Chain</p>
                <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-[#09090B]">
                  Every remediation passes 8 deterministic gates.
                </h2>
              </div>
              <p className="text-xs text-[#64748B]">Click any gate to inspect what it protects</p>
            </div>

            <div className="mt-8 grid gap-6 lg:grid-cols-12">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-7">
                {SAFETY_GUARDS.map((g, idx) => {
                  const selected = idx === activeGuardIdx
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setActiveGuardIdx(idx)}
                      className={`rounded-xl border p-3.5 text-left transition-all ${
                        selected
                          ? 'border-[#09090B] bg-[#09090B] text-white shadow-sm'
                          : 'border-[#E2E8F0] bg-white text-[#09090B] hover:border-[#94A3B8]'
                      }`}
                    >
                      <span className={`font-mono text-[11px] ${selected ? 'text-blue-300' : 'text-[#64748B]'}`}>
                        {g.step}
                      </span>
                      <p className="mt-1 text-xs font-bold">{g.name}</p>
                    </button>
                  )
                })}
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs lg:col-span-5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-[#2563EB]">
                    GATE {activeGuard.step} · {activeGuard.id}
                  </span>
                  <Activity className="h-4 w-4 text-[#64748B]" />
                </div>
                <h3 className="mt-3 text-xl font-bold text-[#09090B]">{activeGuard.name}</h3>
                <p className="mt-2 text-sm text-[#475569]">{activeGuard.rule}</p>
                <div className="mt-4 rounded-xl bg-[#F8FAFC] p-3.5 text-xs text-[#09090B] ring-1 ring-[#E2E8F0]">
                  <span className="font-semibold">Why it matters:</span> {activeGuard.outcome}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Architecture Band */}
        <section id="architecture" className="border-t border-[#E2E8F0] bg-[#09090B] py-16 text-white">
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 px-4 md:flex-row md:items-center md:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-widest text-blue-400">Hexagonal Architecture</p>
              <h2 className="mt-2 text-2xl font-bold sm:text-3xl">
                Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn
              </h2>
              <p className="mt-2 text-sm text-slate-300">
                Pure Python core enforced by automated import-boundary tests, FastAPI + SQLite WAL, and a React 19 +
                Tailwind v4 operator console.
              </p>
            </div>
            <a
              href="#/overview"
              onClick={(e) => {
                e.preventDefault()
                navigate('/overview')
              }}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-[#09090B] hover:bg-slate-100"
            >
              Open Console
              <ArrowRight className="h-4 w-4" />
            </a>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E2E8F0] bg-white py-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#64748B] md:px-8">
          <div className="flex items-center gap-2">
            <CordonLogo size={20} />
            <span className="font-semibold text-[#09090B]">CordonOps</span>
            <span>· Bounded AI SRE Control Plane</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="#/overview" className="hover:text-[#09090B]">Overview</a>
            <a href="#/alerts" className="hover:text-[#09090B]">Alert Feed</a>
            <a href="#/topology" className="hover:text-[#09090B]">Topology</a>
            <a href="#/memory" className="hover:text-[#09090B]">Memory</a>
            <a href="#/approvals" className="hover:text-[#09090B]">Approvals</a>
          </div>
        </div>
      </footer>
    </div>
  )
}
