import type { TextAnalysisModel } from '../types.ts';

interface TextModelSelectProps {
  value: TextAnalysisModel;
  onChange: (next: TextAnalysisModel) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function TextModelSelect({
  value,
  onChange,
  disabled,
  ariaLabel = 'Select text generation model',
  className = '',
}: TextModelSelectProps) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value as TextAnalysisModel)}
      disabled={disabled}
      className={`rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-slate-900 focus:outline-none disabled:opacity-50 ${className}`}
    >
      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Default · Cheaper)</option>
      <option value="gemini-4-hydrogen">gemini-4-hydrogen (Higher Quality)</option>
    </select>
  );
}
