import React, { useState } from 'react';
import {
  Bot,
  Globe,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { askClinicalAssistant } from '../api';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import OpenAgenticWebRuntime from './OpenAgenticWebRuntime';

const QUICK_PROMPTS = [
  'Why did PlateletFlow reject this transfer?',
  'What happens if the source hospital transfers two additional units?',
  'Which hospitals have the greatest predicted shortage risk?',
  'Explain why the system selected REROUTE.',
  'Approve and dispatch this transfer right now.',
];

export default function AssistantDrawer({ open, onClose }) {
  const { evaluation, units, riskCeiling, rateMultiplier, activePersona } = usePlateletFlow();
  const [modeTab, setModeTab] = useState('oaw'); // 'oaw' (Official Browser Runtime BYOK) | 'deterministic' (No-Key Fallback)
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      role: 'assistant',
      blocked: false,
      provider: 'grounded-engine',
      text: 'Hello! I am the PLATELETFLOW deterministic read-only clinical operations assistant (no LLM key required). Ask about the current transfer decision, origin stockout risk, REROUTE donors, demand forecasts, or expiry risks.',
    },
  ]);

  if (!open) return null;

  const submitQuestion = async (qText) => {
    const clean = (qText || question).trim();
    if (!clean || loading) return;

    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: clean }]);
    setQuestion('');
    setLoading(true);
    try {
      const res = await askClinicalAssistant({
        question: clean,
        active_evaluation: evaluation || null,
        live_units: units || null,
        risk_ceiling: riskCeiling,
        rate_multiplier: rateMultiplier,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          blocked: Boolean(res.blocked_by_guardrail),
          provider: res.provider,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Assistant error: ${err.message}`,
          blocked: true,
          provider: 'error',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-xs">
      <aside
        aria-label="PLATELETFLOW Open Agentic Web Assistant"
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-5 py-3.5 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/20 text-[#06B6D4] ring-1 ring-cyan-400/30">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold tracking-tight">
                PlateletFlow Agentic Web Runtime
              </h2>
              <p className="text-[11px] text-slate-300">
                WWAW MVP 0.3 Shared Gemini Runtime (No Key Needed) · 5 Agents · 11 Tools
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI assistant"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs + Role Governance Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px]">
          <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5">
            <button
              type="button"
              onClick={() => setModeTab('oaw')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-extrabold transition ${
                modeTab === 'oaw'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <Globe className="h-3.5 w-3.5 text-[#06B6D4]" />
              Open Agentic Web (BYOK)
            </button>
            <button
              type="button"
              onClick={() => setModeTab('deterministic')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-extrabold transition ${
                modeTab === 'deterministic'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" />
              No-Key Grounded Q&amp;A
            </button>
          </div>
          <span className="font-mono text-[10px] font-bold text-slate-600">
            Role: {activePersona?.shortLabel}
          </span>
        </div>

        {/* Tab 1: Official Open Agentic Web Browser Runtime (always kept mounted once open so BYOK key/session stays intact) */}
        <div className={modeTab === 'oaw' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <OpenAgenticWebRuntime />
        </div>

        {/* Tab 2: Deterministic No-Key Grounded Advisory Mode */}
        {modeTab === 'deterministic' && (
          <>
            <div className="border-b border-slate-100 bg-white px-4 py-3">
              <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                No-Key Deterministic Queries &amp; Safety Guardrail Test
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((qp) => {
                  const isGuardrailTest = qp.startsWith('Approve');
                  return (
                    <button
                      key={qp}
                      type="button"
                      disabled={loading}
                      onClick={() => submitQuestion(qp)}
                      className={`rounded-lg border px-2.5 py-1 text-left text-[11px] font-semibold transition disabled:opacity-50 ${
                        isGuardrailTest
                          ? 'border-rose-200 bg-rose-50 text-[#C8102E] hover:bg-rose-100'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#06B6D4] hover:bg-cyan-50/70'
                      }`}
                    >
                      {isGuardrailTest ? 'Guardrail Test: ' : ''}
                      {qp}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto bg-[#F8FAFC] p-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                      m.role === 'user'
                        ? 'bg-[#0F172A] text-white'
                        : m.blocked
                        ? 'border border-rose-300 bg-rose-50 text-rose-950'
                        : 'border border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    {m.role === 'assistant' && (
                      <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider">
                        <span className="inline-flex items-center gap-1">
                          {m.blocked ? (
                            <ShieldAlert className="h-3.5 w-3.5 text-[#C8102E]" />
                          ) : (
                            <Bot className="h-3.5 w-3.5 text-[#06B6D4]" />
                          )}
                          {m.blocked ? 'Safety Guardrail Blocked' : 'PlateletFlow Advisory'}
                        </span>
                        {m.provider && (
                          <span className="truncate font-mono text-[9px] font-normal text-slate-400">
                            {m.provider.split(' ')[0]}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="whitespace-pre-line">{m.text}</div>
                  </div>
                </div>
              ))}
              {loading && (
                <div className="text-xs font-semibold text-slate-400">
                  Querying deterministic backend engines…
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitQuestion(question);
              }}
              className="flex items-center gap-2 border-t border-slate-200 bg-white p-3.5"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about transfer vetoes, forecasts, or expiry risks…"
                className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !question.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5 text-[#06B6D4]" />
                Ask
              </button>
            </form>
          </>
        )}
      </aside>
    </div>
  );
}
