import { ArrowRight, Loader2, Sparkles, Square } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { applyOutdatedFlags, computeImpactPreview } from '../../lib/dependencies.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { ImpactPreview, Project, Scene, TextAnalysisModel } from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';
import { TextModelSelect } from '../TextModelSelect.tsx';

interface Step07VideoPromptsProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: 8) => Promise<void>;
}

export function Step07VideoPrompts({
  project,
  onSaveProject,
  onGoToStep,
}: Step07VideoPromptsProps) {
  const [model, setModel] = useState<TextAnalysisModel>('gemini-3.5-flash-lite');
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{
    sceneId: string;
    videoPrompt: string;
    impact: ImpactPreview;
  } | null>(null);

  async function handleGenerateAll() {
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.generateVideoPrompts(project.id, model);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not generate video prompts.');
      }
    } finally {
      setGenerating(false);
    }
  }

  async function commitPromptEdit(sceneId: string, videoPrompt: string, markOutdated: boolean) {
    let next: Project = {
      ...project,
      scenes: project.scenes.map((s) =>
        s.id === sceneId
          ? { ...s, videoPrompt, outdatedFlags: { ...s.outdatedFlags, videoPrompt: false } }
          : s,
      ),
    };
    if (markOutdated) {
      next = applyOutdatedFlags(next, 'video_prompt', { sceneId });
    }
    await onSaveProject(next);
  }

  function handleBlurPrompt(scene: Scene, nextVal: string) {
    if (nextVal === scene.videoPrompt) return;
    const impact = computeImpactPreview(project, 'video_prompt', { sceneId: scene.id });
    if (impact) {
      setPendingEdit({ sceneId: scene.id, videoPrompt: nextVal, impact });
      return;
    }
    void commitPromptEdit(scene.id, nextVal, false);
  }

  const generatedScenes = project.scenes.filter((s) => Boolean(s.selectedImageId));
  const pendingImageScenes = project.scenes.filter((s) => !s.selectedImageId);
  const isPartialRun = generatedScenes.length > 0 && pendingImageScenes.length > 0;
  const visibleScenes = generatedScenes.length > 0 ? generatedScenes : project.scenes;

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-600">
          <p className="text-sm font-semibold text-slate-900">
            5-Second Motion Prompts
            {isPartialRun && (
              <span className="ml-2 font-mono-tabular text-xs font-medium text-amber-800">
                · {generatedScenes.length} of {project.scenes.length} scenes ready
              </span>
            )}
          </p>
          <p className="mt-0.5">
            Each prompt directs camera and subject motion from the scene's chosen starting image (~$
            {model === 'gemini-3.5-flash-lite' ? '0.002' : '0.01'} est.).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <TextModelSelect
            value={model}
            onChange={setModel}
            disabled={generating}
            ariaLabel="Motion prompt generation model"
          />
          <button
            type="button"
            onClick={handleGenerateAll}
            disabled={generating}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>
              {generating
                ? 'Writing Prompts...'
                : isPartialRun
                  ? `Generate Prompts (${generatedScenes.length} Scenes)`
                  : 'Generate Motion Prompts'}
            </span>
          </button>
          {generating && (
            <button
              type="button"
              onClick={() => abortAllActiveRequests()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 px-3.5 py-2 text-xs font-medium hover:bg-amber-100"
            >
              <Square className="h-3 w-3 fill-amber-950" />
              <span>Stop</span>
            </button>
          )}
        </div>
      </div>

      {isPartialRun && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          Pilot / Partial Run: Continuing with the{' '}
          <span className="font-semibold">{generatedScenes.length}</span> scene
          {generatedScenes.length === 1 ? '' : 's'} generated in Step 06. The remaining{' '}
          {pendingImageScenes.length} scene{pendingImageScenes.length === 1 ? '' : 's'} will stay paused until
          you return to Step 06.
        </div>
      )}

      <LiveFailoverBanner
        active={generating}
        label="Writing 5-second motion prompts..."
        hasError={Boolean(error)}
      />

      {notice && (
        <p className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2">
          {notice}
        </p>
      )}
      {error && (
        <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      <div className="space-y-3">
        {visibleScenes.map((scene) => {
          const thumb =
            scene.imageOptions.find((o) => o.id === scene.selectedImageId) ??
            scene.imageOptions[0];
          return (
            <div
              key={scene.id}
              className="border border-slate-200 rounded-xl p-4 bg-white flex flex-col sm:flex-row gap-4"
            >
              <div className="w-full sm:w-40 shrink-0">
                <div
                  className={`rounded-lg overflow-hidden bg-slate-100 border border-slate-200 ${
                    project.setup.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-video'
                  }`}
                >
                  {thumb ? (
                    <img
                      src={thumb.url}
                      alt={`Scene ${scene.index} frame`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                      No frame
                    </div>
                  )}
                </div>
              </div>

              <div className="flex-1 space-y-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    <span className="font-mono-tabular text-slate-500">
                      Scene {String(scene.index).padStart(2, '0')}
                    </span>{' '}
                    · {scene.title}
                  </span>
                  {scene.outdatedFlags.videoPrompt && (
                    <span className="text-xs font-medium text-amber-700">Outdated</span>
                  )}
                </div>
                <p className="text-xs text-slate-500 italic">"{scene.narration}"</p>
                <textarea
                  rows={2}
                  defaultValue={scene.videoPrompt}
                  onBlur={(e) => handleBlurPrompt(scene, e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>
          );
        })}
      </div>

      {isPartialRun && (
        <details className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-slate-700">
            Skipped scenes awaiting images in Step 06 ({pendingImageScenes.length})
          </summary>
          <ul className="mt-2 space-y-1 text-slate-500">
            {pendingImageScenes.map((s) => (
              <li key={s.id}>
                Scene {String(s.index).padStart(2, '0')} · {s.title}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex justify-end pt-2 border-t border-slate-100">
        <button
          type="button"
          onClick={async () => {
            await onSaveProject({
              ...project,
              stepStatuses: { ...project.stepStatuses, 7: 'complete' },
            });
            await onGoToStep(8);
          }}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
        >
          <span>Continue to Pilot Test</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <ImpactDialog
        open={Boolean(pendingEdit)}
        title="Video Prompt Edit Affects Rendered Clip"
        impact={pendingEdit?.impact ?? null}
        onCancel={() => setPendingEdit(null)}
        onApplyMarkOutdated={async () => {
          if (!pendingEdit) return;
          const { sceneId, videoPrompt } = pendingEdit;
          setPendingEdit(null);
          await commitPromptEdit(sceneId, videoPrompt, true);
        }}
      />
    </div>
  );
}
