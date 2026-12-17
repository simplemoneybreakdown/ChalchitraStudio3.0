import { X } from 'lucide-react';
import type { Project } from '../types.ts';

interface SpendDrawerProps {
  project: Project;
  open: boolean;
  onClose: () => void;
}

export function SpendDrawer({ project, open, onClose }: SpendDrawerProps) {
  if (!open) return null;

  const totalCredits = project.spendLedger.reduce((acc, e) => acc + e.credits, 0);
  const totalUsd = project.spendLedger.reduce((acc, e) => acc + e.costUsd, 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30">
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Project Spend Ledger</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {project.name} · <span className="font-mono-tabular">{totalCredits} Flow credits</span> ·{' '}
              <span className="font-mono-tabular">${totalUsd.toFixed(3)} API est.</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close spend ledger"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {project.spendLedger.length === 0 ? (
            <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center">
              <p className="text-sm font-medium text-slate-800">No AI spend recorded yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Every research run, image batch, 5-second video clip, and TTS pass logs its account, model, and cost here.
              </p>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-3">Step</th>
                    <th className="py-2.5 px-3">Action</th>
                    <th className="py-2.5 px-3">Account</th>
                    <th className="py-2.5 px-3">Model</th>
                    <th className="py-2.5 px-3 text-right">Units</th>
                    <th className="py-2.5 px-3 text-right">Credits / Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {project.spendLedger.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-500">
                        {String(entry.step).padStart(2, '0')}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 font-medium">{entry.action}</td>
                      <td className="py-2.5 px-3 text-slate-600">{entry.accountName}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{entry.model}</td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700">
                        {entry.units}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-900">
                        {entry.credits > 0 ? `${entry.credits} cr` : `$${entry.costUsd.toFixed(3)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
