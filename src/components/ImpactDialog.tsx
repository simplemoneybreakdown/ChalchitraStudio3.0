import { AlertTriangle, X } from 'lucide-react';
import { stepLabel } from '../lib/dependencies.ts';
import type { ImpactPreview } from '../types.ts';

interface ImpactDialogProps {
  open: boolean;
  title: string;
  impact: ImpactPreview | null;
  onCancel: () => void;
  onApplyMarkOutdated: () => void;
  onApplyAndRegenerate?: () => void;
  regenerateLabel?: string;
}

export function ImpactDialog({
  open,
  title,
  impact,
  onCancel,
  onApplyMarkOutdated,
  onApplyAndRegenerate,
  regenerateLabel = 'Apply & Regenerate Now',
}: ImpactDialogProps) {
  if (!open || !impact) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              <p className="text-xs text-slate-500 mt-1">
                Downstream assets already exist. Confirm how to handle affected work before saving.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs">
          <div>
            <span className="font-medium text-slate-700">Steps marked outdated: </span>
            <span className="text-slate-900">
              {impact.affectedSteps.map((s) => stepLabel(s)).join(', ')}
            </span>
          </div>
          <div>
            <span className="font-medium text-slate-700">Already generated: </span>
            <span className="text-slate-900">{impact.alreadyGeneratedSummary}</span>
          </div>
          <div className="font-mono-tabular text-slate-600">
            Prior spend on affected steps: {impact.alreadySpentCredits} Flow credits · $
            {impact.alreadySpentUsd.toFixed(3)}
          </div>
          <div className="pt-1 border-t border-slate-200 font-mono-tabular text-slate-800">
            Estimated regeneration: {impact.regenerateEstimate.credits} Flow credits · $
            {impact.regenerateEstimate.estimatedUsd.toFixed(2)} ({impact.regenerateEstimate.breakdown})
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onApplyMarkOutdated}
            className="px-4 py-2 rounded-lg border border-slate-900 bg-white text-sm font-medium text-slate-900 hover:bg-slate-100"
          >
            Apply & Mark Outdated
          </button>
          {onApplyAndRegenerate && (
            <button
              type="button"
              onClick={onApplyAndRegenerate}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
            >
              {regenerateLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
