import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { usePlateletFlow } from '../context/PlateletFlowContext';

const IRREVERSIBLE_DIALOGS = {
  approve_transfer: {
    title: 'Approve this platelet transfer?',
    sentence:
      'Confirming executes an authorised inter-hospital transfer in the simulated PlateletFlow network and locks the unit in the 10-stage transfer lifecycle.',
    confirm: 'Approve & Lock Transfer',
    decline: 'Keep Pending',
  },
  reject_transfer: {
    title: 'Reject this transfer proposal?',
    sentence:
      'Confirming formally rejects the proposal and writes an immutable clinician decision entry to the audit trail.',
    confirm: 'Confirm Rejection',
    decline: 'Keep Pending',
  },
};

function openClinicalConfirmDialog(item) {
  return new Promise((resolve) => {
    const copy = IRREVERSIBLE_DIALOGS[item.action] || {
      title: `Confirm ${item.action}?`,
      sentence: 'This clinical action is marked irreversible and requires explicit human approval.',
      confirm: 'Confirm Action',
      decline: 'Decline',
    };

    const dialog = document.createElement('dialog');
    dialog.style.cssText =
      'max-width:460px;width:92vw;border:1px solid #cbd5e1;border-radius:16px;padding:20px;background:#fff;color:#0f172a;box-shadow:0 20px 50px rgba(15,23,42,0.35);font-family:Inter,system-ui,sans-serif;';

    const h2 = document.createElement('h2');
    h2.textContent = copy.title;
    h2.tabIndex = -1;
    h2.autofocus = true;
    h2.style.cssText = 'margin:0 0 8px;font-size:16px;font-weight:800;color:#0f172a;';

    const p = document.createElement('p');
    p.textContent = copy.sentence;
    p.style.cssText = 'margin:0 0 12px;font-size:12px;line-height:1.5;color:#475569;';

    const pre = document.createElement('pre');
    pre.textContent = `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments || {}, null, 2)}`;
    pre.style.cssText =
      'margin:0 0 14px;padding:10px;border-radius:10px;background:#0f172a;color:#a5f3fc;font-size:11px;overflow:auto;max-height:180px;';

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

    const declineBtn = document.createElement('button');
    declineBtn.type = 'button';
    declineBtn.textContent = copy.decline;
    declineBtn.style.cssText =
      'padding:8px 14px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:12px;font-weight:700;cursor:pointer;';
    declineBtn.addEventListener('click', () => dialog.close('decline'));

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = copy.confirm;
    confirmBtn.style.cssText =
      'padding:8px 14px;border-radius:10px;border:none;background:#c8102e;color:#fff;font-size:12px;font-weight:800;cursor:pointer;';
    confirmBtn.addEventListener('click', () => dialog.close('confirm'));

    row.append(declineBtn, confirmBtn);
    dialog.append(h2, p, pre, row);

    dialog.addEventListener('close', () => {
      const ok = dialog.returnValue === 'confirm';
      dialog.remove();
      resolve(ok);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

export default function OpenAgenticWebRuntime() {
  const containerRef = useRef(null);
  const bootedRef = useRef(false);
  const { oawDiscovery } = usePlateletFlow();
  const [status, setStatus] = useState({
    state: 'loading',
    text: 'Checking shared Gemini service (/api/llm/health) and booting Open Agentic Web runtime…',
  });
  const [llmHealth, setLlmHealth] = useState(null);

  useEffect(() => {
    if (!containerRef.current) return undefined;
    let active = true;

    async function probeSharedGeminiHealth() {
      try {
        const res = await fetch('/api/llm/health', { cache: 'no-store' });
        if (res.status === 429) {
          return { reachable: true, configured: false, rateLimited: true, status: 429 };
        }
        if (!res.ok) {
          return { reachable: false, configured: false, status: res.status };
        }
        const json = await res.json();
        return {
          reachable: true,
          configured: Boolean(json?.configured),
          publisherFunded: Boolean(json?.publisher_funded),
          model: json?.model || 'gemini-3.5-flash-lite',
          status: 200,
        };
      } catch {
        return { reachable: false, configured: false, status: 0 };
      }
    }

    async function startRuntime() {
      try {
        const originUrl = `${window.location.origin}/`;
        const runtimeUrl = `${originUrl}runtime/index.js`;
        const [mod, healthInfo] = await Promise.all([
          import(/* @vite-ignore */ runtimeUrl),
          probeSharedGeminiHealth(),
        ]);
        if (!active || bootedRef.current) return;
        bootedRef.current = true;
        setLlmHealth(healthInfo);

        const booted = await mod.boot('#agent-app', {
          originUrl,
          sandboxWorkerUrl: `${originUrl}runtime/sandbox-worker.js`,
        });

        const defaultReview = booted.engine.onActionConfirm;
        booted.engine.onActionConfirm = async (items) => {
          const pageOrigin = window.location.origin;
          if (
            items.length === 1 &&
            items[0].origin === pageOrigin &&
            Object.hasOwn(IRREVERSIBLE_DIALOGS, items[0].action)
          ) {
            return openClinicalConfirmDialog(items[0]);
          }
          return defaultReview(items);
        };

        const isPublisherFunded = Boolean(booted.engine.publisherFundedLLM);
        const hasVisitorKey = Boolean(booted.engine.byokKey && booted.engine.byokKey !== 'demo');

        // Reconcile the inner runtime pill with the real /api/llm/health result so status messages never contradict.
        const innerBadge = containerRef.current?.querySelector('.ns-llmbadge');
        if (innerBadge && isPublisherFunded && !hasVisitorKey) {
          if (healthInfo.reachable && healthInfo.configured) {
            innerBadge.className = 'ns-llmbadge verified';
            innerBadge.textContent = `● Shared Gemini Ready (${healthInfo.model})`;
            innerBadge.title =
              'Verified via /api/llm/health. Public visitors do not need an API key. Optional BYOK is available in ⚙ AI model settings.';
          } else if (healthInfo.rateLimited) {
            innerBadge.className = 'ns-llmbadge error';
            innerBadge.textContent = 'Shared Gemini quota busy (HTTP 429)';
          } else {
            innerBadge.className = 'ns-llmbadge error';
            innerBadge.textContent = 'Shared Gemini unavailable — optional BYOK';
          }
        }

        // Clarify that the ⚙ AI model settings panel is strictly OPTIONAL when publisher-funded Gemini is ready.
        const settingsSummary = containerRef.current?.querySelector('.ns-settings summary');
        if (settingsSummary && isPublisherFunded && !hasVisitorKey) {
          settingsSummary.textContent = '⚙ Optional BYOK / AI model settings (not required for visitors)';
        }

        if (active) {
          if (isPublisherFunded && !hasVisitorKey) {
            if (healthInfo.reachable && healthInfo.configured) {
              setStatus({
                state: 'ready',
                text: `Shared Gemini AI Ready (${healthInfo.model}, verified via /api/llm/health) — no visitor API key required. Optional BYOK is available below only if you prefer your own provider key.`,
              });
            } else if (healthInfo.rateLimited) {
              setStatus({
                state: 'warning',
                text: 'Shared Gemini Free-Tier rate limit is temporarily busy (HTTP 429). Deterministic PlateletFlow tools remain fully operational, or supply an optional BYOK key below.',
              });
            } else {
              setStatus({
                state: 'warning',
                text: 'Shared Gemini proxy is currently unavailable on this host. Deterministic PlateletFlow clinical tools remain operational, or supply an optional BYOK key in settings below.',
              });
            }
          } else if (hasVisitorKey) {
            setStatus({
              state: 'ready',
              text: 'Using your optional browser-local BYOK provider key (stays in browser; never sent to partner hospitals).',
            });
          } else {
            setStatus({
              state: 'needs-key',
              text: 'Open Agentic Web Runtime ready: configure a provider key in ⚙ AI model settings below.',
            });
          }
        }
      } catch (err) {
        if (active) {
          setStatus({
            state: 'error',
            text: `Runtime boot warning: ${err.message}. Deterministic clinical controls remain fully operational.`,
          });
        }
      }
    }

    startRuntime();
    return () => {
      active = false;
    };
  }, []);

  const partnerBadge =
    oawDiscovery?.partnerStatus === 'verified'
      ? { cls: 'bg-emerald-100 text-emerald-900 border-emerald-200', text: 'Partner Peer: Verified (Live)' }
      : oawDiscovery?.partnerStatus === 'reachable'
      ? { cls: 'bg-cyan-100 text-cyan-900 border-cyan-200', text: 'Partner Peer: Reachable (Manifest Only)' }
      : oawDiscovery?.partnerStatus === 'configured'
      ? { cls: 'bg-slate-100 text-slate-700 border-slate-200', text: 'Partner Peer: Configured (Consent on Call)' }
      : oawDiscovery?.partnerStatus === 'checking'
      ? { cls: 'bg-slate-100 text-slate-600 border-slate-200', text: 'Partner Peer: Checking…' }
      : { cls: 'bg-amber-100 text-amber-900 border-amber-200', text: 'Partner Peer: Unavailable' };

  return (
    <div className="flex h-full w-full min-w-0 flex-col">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-[11px] font-semibold ${
          status.state === 'error'
            ? 'border-rose-200 bg-rose-50 text-[#C8102E]'
            : status.state === 'warning'
            ? 'border-amber-200 bg-amber-50 text-amber-950'
            : status.state === 'ready'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : 'border-cyan-200 bg-cyan-50/70 text-cyan-950'
        }`}
      >
        <div className="flex min-w-0 items-start gap-2">
          {status.state === 'error' || status.state === 'warning' ? (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : status.state === 'ready' ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
          ) : (
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#06B6D4]" />
          )}
          <span className="break-words">{status.text}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {llmHealth && (
            <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
              {llmHealth.configured ? 'Mode: Shared Gemini (Free Tier)' : 'Mode: Fallback / Optional BYOK'}
            </span>
          )}
          <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${partnerBadge.cls}`}>
            {partnerBadge.text}
          </span>
        </div>
      </div>

      <div className="w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-white p-2">
        <div id="agent-app" ref={containerRef} className="min-h-[420px] w-full max-w-full" />
      </div>
    </div>
  );
}
