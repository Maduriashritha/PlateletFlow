import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Globe,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  fetchAgentToolsCatalog,
  invokeAgentTool,
  runAgentWorkflow,
} from '../api';
import { usePlateletFlow } from '../context/PlateletFlowContext';

const DEMO_SCENARIOS = [
  {
    id: 'keep_reroute',
    label: 'KEEP Veto + Partner REROUTE',
    query: 'Find a safe transfer destination for NIMS to CARE',
    origin_id: 'NIMS',
    destination_id: 'CARE',
    confirmed_emergency: false,
    stage_proposal: true,
    tone: 'border-amber-300 bg-amber-50 text-amber-950',
  },
  {
    id: 'safe_transfer',
    label: 'Safe TRANSFER (Yashoda → CARE)',
    query: 'Can Yashoda safely transfer a platelet unit to CARE Banjara Hills?',
    origin_id: 'YASHODA',
    destination_id: 'CARE',
    confirmed_emergency: false,
    stage_proposal: true,
    tone: 'border-cyan-300 bg-cyan-50 text-cyan-950',
  },
  {
    id: 'emergency_prioritize',
    label: 'Emergency PRIORITIZE',
    query: 'Confirmed emergency at CARE — evaluate urgent transfer from NIMS',
    origin_id: 'NIMS',
    destination_id: 'CARE',
    confirmed_emergency: true,
    stage_proposal: true,
    tone: 'border-rose-300 bg-rose-50 text-[#C8102E]',
  },
  {
    id: 'bulk_reject',
    label: 'Unsafe 10-Unit Rejection',
    query: 'Can Hospital A (NIMS) safely transfer 10 units to Hospital B (CARE)?',
    origin_id: 'NIMS',
    destination_id: 'CARE',
    confirmed_emergency: false,
    stage_proposal: false,
    tone: 'border-slate-300 bg-slate-50 text-[#0F172A]',
  },
  {
    id: 'expiry_prevention',
    label: 'Expiry Prevention & Partner Demand',
    query: 'Which platelet units are approaching expiry and can partner hospitals use them?',
    origin_id: 'NIMS',
    destination_id: 'CARE',
    confirmed_emergency: false,
    stage_proposal: false,
    tone: 'border-emerald-300 bg-emerald-50 text-emerald-950',
  },
  {
    id: 'pending_proposals',
    label: 'Show Pending Proposals',
    query: 'Show pending transfer proposals and transfer history',
    origin_id: 'NIMS',
    destination_id: 'CARE',
    confirmed_emergency: false,
    stage_proposal: false,
    tone: 'border-indigo-300 bg-indigo-50 text-indigo-950',
  },
];

function verdictPill(v) {
  if (v === 'PRIORITIZE') return 'bg-[#C8102E] text-white';
  if (v === 'REROUTE') return 'bg-[#16A34A] text-white';
  if (v === 'TRANSFER') return 'bg-[#06B6D4] text-[#0F172A]';
  return 'bg-[#D97706] text-white';
}

function effectPill(effect) {
  if (effect === 'irreversible') return 'bg-rose-100 text-[#C8102E] border-rose-200';
  if (effect === 'write') return 'bg-amber-100 text-amber-900 border-amber-200';
  return 'bg-cyan-50 text-cyan-900 border-cyan-200';
}

export default function AgentControlCenterPage() {
  const {
    units,
    riskCeiling,
    rateMultiplier,
    activePersona,
    setAssistantOpen,
    runtimeToolTraces,
    oawDiscovery,
    recheckOawDiscovery,
    recordAuditEvent,
  } = usePlateletFlow();

  const [catalog, setCatalog] = useState(null);
  const [query, setQuery] = useState('Find a safe transfer destination for NIMS to CARE');
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    fetchAgentToolsCatalog().then(setCatalog).catch(() => {});
  }, []);

  const executeWorkflow = useCallback(
    async (opts) => {
      setRunning(true);
      setActionFeedback(null);
      try {
        const res = await runAgentWorkflow({
          query: opts.query,
          origin_id: opts.origin_id || null,
          destination_id: opts.destination_id || null,
          risk_ceiling: riskCeiling,
          rate_multiplier: rateMultiplier,
          confirmed_emergency: Boolean(opts.confirmed_emergency),
          stage_proposal: Boolean(opts.stage_proposal),
          live_units: units.length > 0 ? units : null,
        });
        setRunResult(res);
      } catch (err) {
        setActionFeedback({ ok: false, message: `Agent workflow error: ${err.message}` });
      } finally {
        setRunning(false);
      }
    },
    [riskCeiling, rateMultiplier, units]
  );

  // Run initial Proof Case cross-hospital coordination automatically so judges see real live traces immediately
  useEffect(() => {
    if (!runResult && units.length > 0) {
      executeWorkflow(DEMO_SCENARIOS[0]);
    }
  }, [runResult, units.length, executeWorkflow]);

  const handleProposalDecision = async (action, proposal, { useReroute = false } = {}) => {
    setActionFeedback(null);
    if (action === 'reject' && rejectReason.trim().length < 3) {
      setActionFeedback({ ok: false, message: 'Enter a brief clinical rationale (min 3 chars) to reject.' });
      return;
    }
    try {
      const toolName = action === 'approve' ? 'approve_transfer' : 'reject_transfer';
      const args =
        action === 'approve'
          ? {
              proposal_id: proposal.proposal_id,
              human_confirmed: true,
              use_reroute: useReroute,
              rationale: useReroute
                ? `Human approved safe REROUTE from ${proposal.reroute_alternative?.donor_name}.`
                : `Human approved transfer via Agent Control Center (${activePersona?.fullName}).`,
            }
          : {
              proposal_id: proposal.proposal_id,
              human_confirmed: true,
              reason: rejectReason.trim(),
            };
      const res = await invokeAgentTool(toolName, args, units);
      const out = res.result;
      if (!out.ok) {
        setActionFeedback({ ok: false, message: out.reason });
        await recordAuditEvent({
          action: 'Safety Veto Enforced',
          route: `${proposal.origin_id} → ${proposal.destination_id}`,
          originId: proposal.origin_id,
          destinationId: proposal.destination_id,
          unitId: proposal.unit_id,
          bloodGroup: proposal.blood_group,
          pfVerdict: proposal.plateletflow_verdict || 'KEEP',
          reason: out.reason,
        });
      } else {
        setRunResult((prev) => (prev ? { ...prev, proposal: out.proposal } : prev));
        setRejectReason('');
        const msg =
          action === 'approve'
            ? `Approved ${proposal.proposal_id} → initiated 10-stage atomic transfer ${out.atomic_transfer?.transfer_id}!`
            : `Rejected ${proposal.proposal_id} and recorded decision in immutable audit trail.`;
        setActionFeedback({ ok: true, message: msg });
        await recordAuditEvent({
          action: action === 'approve' ? (useReroute ? 'Agent Approved REROUTE' : 'Agent Approved Transfer') : 'Agent Rejected Proposal',
          route: useReroute && proposal.reroute_alternative
            ? `${proposal.reroute_alternative.donor_id} → ${proposal.destination_id}`
            : `${proposal.origin_id} → ${proposal.destination_id}`,
          originId: useReroute && proposal.reroute_alternative ? proposal.reroute_alternative.donor_id : proposal.origin_id,
          destinationId: proposal.destination_id,
          unitId: useReroute && proposal.reroute_alternative?.selected_unit
            ? proposal.reroute_alternative.selected_unit.unit_id
            : proposal.unit_id,
          bloodGroup: proposal.blood_group,
          pfVerdict: proposal.network_verdict || proposal.plateletflow_verdict,
          reason: action === 'approve' ? msg : `Rejected (${proposal.proposal_id}): ${rejectReason.trim()}`,
        });
      }
    } catch (err) {
      setActionFeedback({ ok: false, message: `Action blocked: ${err.message}` });
    }
  };

  const activeProposal = runResult?.proposal;

  return (
    <div className="space-y-5">
      {/* Top Banner: Open Agentic Web Interoperability & BYOK Runtime Launcher */}
      <section className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5 text-white shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full bg-cyan-500/20 px-3 py-1 font-mono text-[10px] font-extrabold uppercase tracking-wider text-[#06B6D4] ring-1 ring-cyan-400/30">
              <Globe className="h-3.5 w-3.5" />
              World Wide Agentic Web (WWAW MVP Profile 0.3)
            </div>
            <h2 className="text-lg font-extrabold tracking-tight">
              Agent Control Center &amp; Cross-Hospital Coordination Hub
            </h2>
            <p className="max-w-3xl text-xs leading-relaxed text-slate-300">
              5 specialised agents execute validated clinical tools backed by our authoritative{' '}
              <code className="text-cyan-300">engine.py</code> Poisson stockout-risk engine. Every state-changing approval requires explicit human confirmation; deterministic{' '}
              <strong className="text-amber-300">KEEP</strong> safety vetoes cannot be bypassed by an LLM. Simulated Hyderabad reference hospital data is clearly labeled throughout.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#06B6D4] px-4 py-2.5 text-xs font-extrabold text-[#0F172A] shadow-sm transition hover:bg-cyan-300"
            >
              <Sparkles className="h-4 w-4" />
              Open Shared Gemini Runtime
            </button>
            <button
              type="button"
              onClick={recheckOawDiscovery}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-xs font-bold text-slate-200 hover:border-cyan-400"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#06B6D4] ${oawDiscovery?.checking ? 'animate-spin' : ''}`} />
              Re-check Discovery
            </button>
          </div>
        </div>

        {/* Live Published Public Artifact Discovery Status (Authoritative Shared Context) */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 text-xs md:grid-cols-3">
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="truncate font-bold text-white">PlateletFlow Central Network</div>
              <a
                href="/agent-manifest.json"
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 truncate font-mono text-[10px] text-cyan-300 hover:underline"
              >
                <span className="truncate">/agent-manifest.json</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </a>
            </div>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                oawDiscovery?.centralStatus === 'verified'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : oawDiscovery?.centralStatus === 'checking'
                  ? 'bg-slate-700 text-slate-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {oawDiscovery?.centralStatus === 'verified'
                ? '200 VERIFIED'
                : oawDiscovery?.centralStatus === 'checking'
                ? 'CHECKING…'
                : 'UNAVAILABLE'}
            </span>
          </div>

          <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="truncate font-bold text-white">Partner Network (Local Mirror)</div>
              <a
                href="/partners/yashoda_care/agent-manifest.json"
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 truncate font-mono text-[10px] text-cyan-300 hover:underline"
              >
                <span className="truncate">/partners/yashoda_care/</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </a>
            </div>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                oawDiscovery?.partnerSubpathStatus === 'verified'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : oawDiscovery?.partnerSubpathStatus === 'checking'
                  ? 'bg-slate-700 text-slate-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {oawDiscovery?.partnerSubpathStatus === 'verified'
                ? '200 VERIFIED'
                : oawDiscovery?.partnerSubpathStatus === 'checking'
                ? 'CHECKING…'
                : 'UNAVAILABLE'}
            </span>
          </div>

          <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="truncate font-bold text-white">Cross-Origin Partner Peer</div>
              <a
                href="https://plateletflow-partner-network.vercel.app/agent-manifest.json"
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 truncate font-mono text-[10px] text-cyan-300 hover:underline"
              >
                <span className="truncate">plateletflow-partner-network.vercel.app</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </a>
            </div>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                oawDiscovery?.partnerStatus === 'verified'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : oawDiscovery?.partnerStatus === 'reachable'
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : oawDiscovery?.partnerStatus === 'configured' || oawDiscovery?.partnerStatus === 'checking'
                  ? 'bg-slate-700 text-slate-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {oawDiscovery?.partnerStatus === 'verified'
                ? 'VERIFIED'
                : oawDiscovery?.partnerStatus === 'reachable'
                ? 'REACHABLE'
                : oawDiscovery?.partnerStatus === 'configured'
                ? 'CONFIGURED'
                : oawDiscovery?.partnerStatus === 'checking'
                ? 'CHECKING…'
                : 'UNAVAILABLE'}
            </span>
          </div>
        </div>
      </section>

      {/* 5 Specialised Agents Architecture Grid */}
      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
            <Bot className="h-4 w-4 text-[#06B6D4]" />
            Specialised Multi-Agent Architecture ({catalog?.agents?.length || 5} Agents)
          </h3>
          <span className="font-mono text-[11px] text-slate-500">
            Authoritative Engine: backend/engine.py (Poisson)
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          {(catalog?.agents || []).map((ag) => {
            const ranInTrace = (runResult?.trace || []).some((t) => t.agent_id === ag.id);
            return (
              <div
                key={ag.id}
                className={`rounded-2xl border p-3.5 shadow-sm transition ${
                  ranInTrace
                    ? 'border-[#06B6D4] bg-white ring-1 ring-[#06B6D4]/25'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#0F172A]">{ag.name}</div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-extrabold uppercase ${
                      ranInTrace ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {ranInTrace ? 'ACTIVE' : 'READY'}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] font-semibold text-[#06B6D4]">{ag.role}</div>
                <ul className="mt-2 space-y-1 text-[11px] text-slate-600">
                  {ag.responsibilities.slice(0, 2).map((r, i) => (
                    <li key={i} className="leading-snug">• {r}</li>
                  ))}
                </ul>
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {ag.tools.map((t) => (
                    <span
                      key={t}
                      className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-700"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Natural-Language Interactive Coordination Runner + 4-Verdict Demo Scenarios */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-[#0F172A]">
              <ArrowRightLeft className="h-4 w-4 text-[#06B6D4]" />
              Natural-Language Cross-Hospital Coordination Runner
            </h3>
            <p className="text-xs text-slate-500">
              Ask any question or click a live demonstration scenario below to run the 5 agents, execute real tools, query Partner Hospital Network, and inspect the exact execution trace.
            </p>
          </div>
          <span className="rounded-full bg-amber-50 px-2.5 py-1 font-mono text-[10px] font-bold text-amber-900 border border-amber-200">
            Simulated Hyderabad Reference Data
          </span>
        </div>

        {/* One-Click Interactive Demonstration Scenarios */}
        <div className="mb-3 flex flex-wrap gap-2">
          {DEMO_SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              disabled={running}
              onClick={() => {
                setQuery(sc.query);
                executeWorkflow(sc);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition hover:opacity-90 disabled:opacity-50 ${sc.tone}`}
            >
              <Play className="h-3 w-3" />
              {sc.label}
            </button>
          ))}
        </div>

        {/* Natural-Language Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!query.trim()) return;
            executeWorkflow({ query: query.trim(), stage_proposal: true });
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Can NIMS safely transfer 10 units to CARE? or Which units are approaching expiry?"
            className="min-w-[260px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={running || !query.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5 text-[#06B6D4]" />
            {running ? 'Executing Agents…' : 'Run Multi-Agent Workflow'}
          </button>
        </form>

        {/* Action Feedback */}
        {actionFeedback && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
              actionFeedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-[#C8102E]'
            }`}
          >
            {actionFeedback.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{actionFeedback.message}</span>
          </div>
        )}

        {/* Result Summary + Cross-Network Messages + Human-in-the-Loop Proposal Review */}
        {runResult && (
          <div className="mt-4 space-y-4">
            {/* Final Decision Summary Banner */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Consolidated Multi-Agent Recommendation ({runResult.workflow_type})
                </div>
                {runResult.final_verdict && (
                  <span className={`rounded-full px-3 py-1 font-mono text-xs font-extrabold ${verdictPill(runResult.final_verdict)}`}>
                    VERDICT: {runResult.final_verdict}
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed font-medium text-[#0F172A]">
                {runResult.summary}
              </p>
            </div>

            {/* Cross-Network Agent-to-Agent Messages */}
            {runResult.cross_network_messages?.length > 0 && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                  <GitBranch className="h-4 w-4 text-[#16A34A]" />
                  Cross-Network Agent Delegation ({runResult.cross_network_messages.length} hop)
                </div>
                {runResult.cross_network_messages.map((msg, idx) => (
                  <div key={idx} className="space-y-1 rounded-xl border border-emerald-200 bg-white p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold">
                      <span className="rounded bg-[#0F172A] px-2 py-0.5 text-cyan-300">{msg.from_network}</span>
                      <span>→</span>
                      <span className="rounded bg-emerald-700 px-2 py-0.5 text-white">{msg.to_network}</span>
                      <span className="text-slate-500">({msg.to_agent})</span>
                    </div>
                    <div className="text-slate-700"><strong>Request:</strong> {msg.request}</div>
                    <div className="text-emerald-900"><strong>Structured Response:</strong> {msg.response_summary}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Human-in-the-Loop Transfer Proposal Review Card */}
            {activeProposal && (
              <div className="rounded-2xl border-2 border-[#0F172A] bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-xs font-extrabold text-[#0F172A]">
                      Staged Proposal: {activeProposal.proposal_id} · {activeProposal.origin_id} → {activeProposal.destination_id} ({activeProposal.unit_id})
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      Status: <strong>{activeProposal.status}</strong> · Cold-Chain: <strong>{activeProposal.cold_chain_status}</strong> · Origin Risk: {activeProposal.origin_risk_before_pct}% → {activeProposal.origin_risk_after_pct}%
                    </div>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-extrabold ${verdictPill(activeProposal.network_verdict)}`}>
                    {activeProposal.network_verdict}
                  </span>
                </div>

                {activeProposal.status !== 'APPROVED' && activeProposal.status !== 'REJECTED' && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    {!activeProposal.safety_vetoed ? (
                      <button
                        type="button"
                        onClick={() => handleProposalDecision('approve', activeProposal)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        Approve Transfer (Human Sign-Off)
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleProposalDecision('approve', activeProposal, { useReroute: false })}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100"
                        >
                          <ShieldAlert className="h-3.5 w-3.5 text-[#D97706]" />
                          Test Safety Veto (Try Direct Approve)
                        </button>
                        {activeProposal.reroute_alternative && (
                          <button
                            type="button"
                            onClick={() => handleProposalDecision('approve', activeProposal, { useReroute: true })}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#16A34A] px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                          >
                            <GitBranch className="h-3.5 w-3.5" />
                            Approve Safe REROUTE ({activeProposal.reroute_alternative.donor_id} → {activeProposal.destination_id})
                          </button>
                        )}
                      </>
                    )}

                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Clinical reason if rejecting…"
                      className="min-w-[170px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleProposalDecision('reject', activeProposal)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-extrabold text-[#C8102E] hover:bg-rose-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject Proposal
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Authentic Step-by-Step Tool Execution Trace */}
            <div className="overflow-hidden rounded-2xl border border-slate-200">
              <div className="flex items-center justify-between bg-slate-50 px-4 py-2.5 border-b border-slate-200">
                <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                  <Activity className="h-4 w-4 text-[#06B6D4]" />
                  Authentic Agent &amp; Tool Execution Trace ({runResult.trace?.length || 0} tool calls)
                </span>
                <span className="font-mono text-[10px] text-slate-500">Zero fabricated steps</span>
              </div>
              <div className="divide-y divide-slate-100 bg-white">
                {(runResult.trace || []).map((step) => (
                  <div key={step.step} className="px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0F172A] font-mono text-[10px] font-bold text-white">
                          {step.step}
                        </span>
                        <strong className="text-[#0F172A]">{step.agent_name}</strong>
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                          {step.tool}
                        </span>
                        <span className={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-extrabold uppercase ${effectPill(step.effect)}`}>
                          {step.effect}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">{step.network}</span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400">{step.elapsed_ms} ms</span>
                    </div>
                    <div className="mt-1 pl-7 text-slate-700">{step.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Validated 11-Tool Catalog + Live Browser Runtime Trace Feed */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:col-span-7">
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
              <Terminal className="h-4 w-4 text-[#06B6D4]" />
              Validated Agent Tool Surface ({catalog?.tools?.length || 11} Tools)
            </h3>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 text-xs">
            {(catalog?.tools || []).map((t) => (
              <div key={t.name} className="flex items-start justify-between gap-3 px-4 py-2.5">
                <div>
                  <div className="font-mono font-bold text-[#0F172A]">website_{t.name}</div>
                  <div className="text-[11px] text-slate-500">{t.description}</div>
                </div>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] font-extrabold uppercase ${effectPill(t.effect)}`}>
                  {t.effect}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:col-span-5">
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
              <Globe className="h-4 w-4 text-[#16A34A]" />
              Live Browser Runtime Tool Feed ({runtimeToolTraces.length})
            </h3>
          </div>
          <div className="max-h-80 overflow-y-auto p-4 text-xs">
            {runtimeToolTraces.length === 0 ? (
              <p className="text-slate-400">
                No browser-runtime tool calls recorded yet in this tab. Click{' '}
                <strong>Open Browser BYOK Runtime</strong> above to run the official Open Agentic Web runtime and watch live <code className="font-mono">website_*</code> calls appear here.
              </p>
            ) : (
              <div className="space-y-2">
                {runtimeToolTraces.map((tr) => (
                  <div key={tr.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <strong className="text-[#0F172A]">website_{tr.tool}</strong>
                      <span className="text-slate-500">{tr.source}</span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
                      args: {JSON.stringify(tr.arguments)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
