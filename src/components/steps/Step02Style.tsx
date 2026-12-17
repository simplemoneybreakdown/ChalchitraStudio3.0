import { ArrowRight, BookmarkPlus, Check, Loader2, Sparkles, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import { applyOutdatedFlags, computeImpactPreview } from '../../lib/dependencies.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { ImpactPreview, Project, StyleGuide, TextAnalysisModel } from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';
import { TextModelSelect } from '../TextModelSelect.tsx';

interface Step02StyleProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: 3) => Promise<void>;
}

export function Step02Style({ project, onSaveProject, onGoToStep }: Step02StyleProps) {
  const [gallery, setGallery] = useState<StyleGuide[]>([]);
  const [draft, setDraft] = useState<StyleGuide>(project.styleGuide);
  const [customPrompt, setCustomPrompt] = useState('');
  const [model, setModel] = useState<TextAnalysisModel>('gemini-3.5-flash-lite');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingImpact, setPendingImpact] = useState<{
    impact: ImpactPreview;
    advanceAfter: boolean;
  } | null>(null);

  useEffect(() => {
    setDraft(project.styleGuide);
  }, [project.id, project.styleGuide]);

  useEffect(() => {
    api
      .getStyles()
      .then((res) => setGallery(res.styles))
      .catch(() => undefined);
  }, []);

  async function handleGenerateFromPlainLanguage() {
    if (!customPrompt.trim()) return;
    setGenerating(true);
    setError(null);
    setMessage(null);
    try {
      const { style } = await api.generateStyle(customPrompt, model);
      setDraft(style);
      setMessage(`Generated structured style guide for "${style.name}". Review or adjust below.`);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setMessage('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not build custom style guide.');
      }
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveToLibrary() {
    setError(null);
    try {
      const toSave: StyleGuide = {
        ...draft,
        id: draft.isCustom ? draft.id : `style-custom-${Date.now().toString(36)}`,
        isCustom: true,
      };
      const res = await api.saveStyle(toSave);
      setGallery(res.styles);
      setDraft(toSave);
      setMessage(`Saved "${toSave.name}" to reusable styles.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save style.');
    }
  }

  async function commitStyle(advanceAfter: boolean, markOutdated: boolean) {
    setSaving(true);
    try {
      let next: Project = {
        ...project,
        styleGuide: draft,
        stepStatuses: { ...project.stepStatuses, 2: 'complete' },
      };
      if (markOutdated) {
        next = applyOutdatedFlags(next, 'visual_style');
      }
      await onSaveProject(next);
      if (advanceAfter) await onGoToStep(3);
    } finally {
      setSaving(false);
    }
  }

  async function handleLockStyle(advanceAfter: boolean) {
    const changed = JSON.stringify(draft) !== JSON.stringify(project.styleGuide);
    if (changed) {
      const impact = computeImpactPreview(project, 'visual_style');
      if (impact) {
        setPendingImpact({ impact, advanceAfter });
        return;
      }
    }
    await commitStyle(advanceAfter, false);
  }

  return (
    <div className="space-y-6">
      {/* Gallery of Example & Saved Styles */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Example & Saved Styles</h2>
          <span className="text-xs text-slate-500">{gallery.length} available styles</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {gallery.map((item) => {
            const selected = draft.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setDraft({ ...item })}
                className={`text-left rounded-xl border overflow-hidden transition-colors bg-white ${
                  selected
                    ? 'border-slate-900 ring-2 ring-slate-900/10'
                    : 'border-slate-200 hover:border-slate-400'
                }`}
              >
                <div className="aspect-video bg-gradient-to-br from-slate-200 to-slate-100 relative overflow-hidden">
                  {item.previewImageUrl ? (
                    <img
                      src={item.previewImageUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-slate-500 px-4 text-center">
                      {item.palette}
                    </div>
                  )}
                </div>
                <div className="p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">{item.name}</span>
                    {selected && <Check className="h-4 w-4 text-slate-900 shrink-0" />}
                  </div>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{item.summary}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Plain-language style generator */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label className="text-sm font-medium text-slate-900">
            Describe a Custom Look in Plain Language
          </label>
          <span className="text-xs text-slate-500">
            Est. ~${model === 'gemini-3.5-flash-lite' ? '0.002' : '0.01'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            placeholder="e.g. Moody 1970s National Geographic film photography with warm Kodachrome grain"
            className="flex-1 min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          />
          <TextModelSelect
            value={model}
            onChange={setModel}
            disabled={generating}
            ariaLabel="Style generation model"
          />
          <button
            type="button"
            onClick={handleGenerateFromPlainLanguage}
            disabled={generating || !customPrompt.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            <span>{generating ? 'Building...' : 'Build Style Guide'}</span>
          </button>
          {generating && (
            <button
              type="button"
              onClick={() => abortAllActiveRequests()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 px-3.5 py-2 text-sm font-medium hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <Square className="h-3.5 w-3.5 fill-amber-950" />
              <span>Stop</span>
            </button>
          )}
        </div>
      </div>

      <LiveFailoverBanner
        active={generating}
        label="Building visual style guide..."
        hasError={Boolean(error)}
        onRetry={() => void handleGenerateFromPlainLanguage()}
      />

      {message && (
        <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      {error && (
        <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {/* Structured Style Guide Editor */}
      <div className="border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Active Style Guide (Injected Into All Prompts)</h2>
          <button
            type="button"
            onClick={handleSaveToLibrary}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-300 rounded-md px-3 py-1.5"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Save Style for Reuse
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Style Name</label>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Mood</label>
            <input
              type="text"
              value={draft.mood}
              onChange={(e) => setDraft({ ...draft, mood: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Color Palette</label>
            <input
              type="text"
              value={draft.palette}
              onChange={(e) => setDraft({ ...draft, palette: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Lighting</label>
            <input
              type="text"
              value={draft.lighting}
              onChange={(e) => setDraft({ ...draft, lighting: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Framing & Camera</label>
            <input
              type="text"
              value={draft.framing}
              onChange={(e) => setDraft({ ...draft, framing: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Surface & Texture</label>
            <input
              type="text"
              value={draft.texture}
              onChange={(e) => setDraft({ ...draft, texture: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">Prompt Directive Suffix</label>
          <textarea
            rows={2}
            value={draft.promptSuffix}
            onChange={(e) => setDraft({ ...draft, promptSuffix: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
        <button
          type="button"
          onClick={() => handleLockStyle(false)}
          disabled={saving}
          className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:bg-slate-100"
        >
          Save Style
        </button>
        <button
          type="button"
          onClick={() => handleLockStyle(true)}
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
        >
          <span>Lock Style & Continue to Research</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <ImpactDialog
        open={Boolean(pendingImpact)}
        title="Visual Style Change Affects Downstream Assets"
        impact={pendingImpact?.impact ?? null}
        onCancel={() => setPendingImpact(null)}
        onApplyMarkOutdated={async () => {
          const info = pendingImpact;
          setPendingImpact(null);
          if (info) await commitStyle(info.advanceAfter, true);
        }}
      />
    </div>
  );
}
