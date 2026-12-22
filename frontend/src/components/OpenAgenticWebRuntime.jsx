import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';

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
  const [status, setStatus] = useState({ state: 'loading', text: 'Booting Open Agentic Web browser runtime…' });

  useEffect(() => {
    if (!containerRef.current) return undefined;
    let active = true;

    async function startRuntime() {
      try {
        const originUrl = `${window.location.origin}/`;
        const runtimeUrl = `${originUrl}runtime/index.js`;
        const mod = await import(/* @vite-ignore */ runtimeUrl);
        if (!active || bootedRef.current) return;
        bootedRef.current = true;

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
        const needsKey =
          !booted.engine.mockLLM &&
          !isPublisherFunded &&
          (!booted.engine.byokKey || booted.engine.byokKey === 'demo');

        if (active) {
          setStatus({
            state: needsKey ? 'needs-key' : 'ready',
            text: isPublisherFunded
              ? 'Shared Gemini AI Ready (no API key required) — 5 specialised agents, 11 validated tools, and Partner Hospital Network connected. Optional BYOK remains available in ⚙ AI model settings.'
              : needsKey
              ? 'Open Agentic Web Runtime ready (BYOK): configure Gemini, Otari, OpenRouter, or OpenAI in ⚙ AI model settings below. Your key stays in your browser and is never sent to partner hospitals.'
              : 'Open Agentic Web Runtime connected to plateletflow_central (5 specialised agents, 11 tools, Partner Hospital Network).',
          });
        }
      } catch (err) {
        if (active) {
          setStatus({
            state: 'error',
            text: `Runtime boot warning: ${err.message}. Deterministic Agent Control Center remains fully operational.`,
          });
        }
      }
    }

    startRuntime();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div
        className={`flex items-start gap-2 border-b px-4 py-2 text-[11px] font-semibold ${
          status.state === 'error'
            ? 'border-rose-200 bg-rose-50 text-[#C8102E]'
            : status.state === 'ready'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : 'border-cyan-200 bg-cyan-50/70 text-cyan-950'
        }`}
      >
        {status.state === 'error' ? (
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        ) : status.state === 'ready' ? (
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
        ) : (
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#06B6D4]" />
        )}
        <span>{status.text}</span>
      </div>

      <div className="flex-1 overflow-y-auto bg-white p-2">
        <div id="agent-app" ref={containerRef} className="min-h-[420px] w-full" />
      </div>
    </div>
  );
}
