import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Download,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';

export default function AuditLogDrawer({
  open,
  onClose,
  logs = [],
  onClearLogs,
  onResetReseedDb,
}) {
  const [query, setQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (actionFilter === 'APPROVE' && !entry.action.toLowerCase().includes('approved')) {
        return false;
      }
      if (actionFilter === 'OVERRIDE' && !entry.action.toLowerCase().includes('override')) {
        return false;
      }
      if (actionFilter === 'KEEP' && !entry.action.toLowerCase().includes('kept')) {
        return false;
      }
      if (!q) return true;
      return [
        entry.route,
        entry.unit_id || entry.unitId,
        entry.blood_group,
        entry.pf_verdict || entry.pfVerdict,
        entry.action,
        entry.reason,
        entry.data_source,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q));
    });
  }, [logs, query, actionFilter]);

  if (!open) return null;

  const handleExportCsv = () => {
    if (!logs.length) return;
    const headers = [
      'Timestamp',
      'Route',
      'Unit ID',
      'Blood Group',
      'PF Verdict',
      'Action',
      'Reason',
      'Source',
    ];
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = logs.map((e) =>
      [
        e.timestamp,
        e.route,
        e.unit_id || e.unitId,
        e.blood_group || '—',
        e.pf_verdict || e.pfVerdict,
        e.action,
        e.reason,
        e.data_source || 'Local DB',
      ]
        .map(escape)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plateletflow-decision-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Searchable Decision Audit Log Drawer"
    >
      <div className="fixed inset-0" onClick={onClose} />
      <aside className="relative z-10 flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="h-5 w-5 text-[#06B6D4]" />
            <div>
              <h2 className="text-sm font-extrabold">
                Decision Logs &amp; Override Audit Drawer ({logs.length})
              </h2>
              <p className="text-[11px] text-slate-300">
                Persisted in <code className="text-cyan-300">decision_logs</code> table
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audit log drawer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="space-y-2.5 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search hospital, unit ID, blood group, verdict, or override reason…"
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs font-medium text-[#0F172A] focus:border-[#06B6D4] focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'APPROVE', label: 'Approved' },
                { id: 'OVERRIDE', label: 'Overrides' },
                { id: 'KEEP', label: 'Kept' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActionFilter(f.id)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                    actionFilter === f.id
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {logs.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-cyan-50"
                  >
                    <Download className="h-3 w-3" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={onClearLogs}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-500 hover:bg-rose-50 hover:text-[#C8102E]"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onResetReseedDb}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-[#B45309] hover:bg-amber-100"
              >
                <RotateCcw className="h-3 w-3" />
                Re-seed DB
              </button>
            </div>
          </div>
        </div>

        {/* Log Entries List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {filteredLogs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-12 text-center text-xs text-slate-400">
              {logs.length === 0
                ? 'No decision logs yet. Approve a transfer, approve a REROUTE, Keep in Place, or submit a clinical Override to record entries.'
                : 'No audit entries match your search query.'}
            </div>
          ) : (
            filteredLogs.map((entry) => {
              const unitId = entry.unit_id || entry.unitId || '—';
              const pfVerdict = entry.pf_verdict || entry.pfVerdict || '—';
              return (
                <article
                  key={entry.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-[#0F172A]">{entry.route}</span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {entry.timestamp}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                        entry.action.includes('Approved') || entry.action.includes('REROUTE')
                          ? 'bg-emerald-100 text-emerald-800'
                          : entry.action.includes('Override')
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-200 text-slate-800'
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {entry.action}
                    </span>
                    <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700 ring-1 ring-slate-200">
                      PF: {pfVerdict}
                    </span>
                    <span className="rounded bg-[#0F172A] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                      {unitId} {entry.blood_group ? `· ${entry.blood_group}` : ''}
                    </span>
                    {entry.data_source && (
                      <span className="ml-auto font-mono text-[9px] text-slate-400">
                        {entry.data_source}
                      </span>
                    )}
                  </div>

                  <p className="mt-2 rounded-lg border border-slate-200/70 bg-white px-3 py-2 text-slate-600">
                    {entry.reason}
                  </p>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
