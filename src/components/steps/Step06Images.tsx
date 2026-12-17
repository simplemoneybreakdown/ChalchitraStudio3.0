import { ArrowRight, Check, Copy, History, Loader2, Pause, Play, Plus, RefreshCw, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import { applyOutdatedFlags, computeImpactPreview } from '../../lib/dependencies.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { ImpactPreview, Project, Scene } from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';

interface Step06ImagesProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onRefreshProject: () => Promise<void>;
  onGoToStep: (step: 7) => Promise<void>;
}

export function Step06Images({
  project,
  onSaveProject,
  onRefreshProject,
  onGoToStep,
}: Step06ImagesProps) {
  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pauseRequested, setPauseRequested] = useState(false);
  const [advanceAfterPause, setAdvanceAfterPause] = useState(false);
  const [pendingSelect, setPendingSelect] = useState<{
    sceneId: string;
    optionId: string;
    impact: ImpactPreview;
  } | null>(null);

  const selectedCount = project.scenes.filter((s) => Boolean(s.selectedImageId)).length;
  const remainingCount = project.scenes.filter(
    (s) => s.imageOptions.length === 0 || Boolean(s.outdatedFlags.image),
  ).length;
  const totalImagesPlanned = remainingCount * project.imageOptionCount;
  const allSelected = project.scenes.length > 0 && selectedCount === project.scenes.length;
  const isPartialReady = selectedCount > 0 && !allSelected;
  const batchRunning = project.job.running && project.job.taskType === 'scene_images';
  const isPausing = batchRunning && (pauseRequested || Boolean(project.job.stopRequested));
  const batchPct =
    project.job.totalUnits > 0
      ? Math.round((project.job.completedUnits / project.job.totalUnits) * 100)
      : 0;

  async function proceedToStep7(markStep6Complete: boolean) {
    await onSaveProject({
      ...project,
      stepStatuses: {
        ...project.stepStatuses,
        6: markStep6Complete
          ? 'complete'
          : project.stepStatuses[6] === 'not_started'
            ? 'active'
            : project.stepStatuses[6],
        7: project.stepStatuses[7] === 'not_started' ? 'active' : project.stepStatuses[7],
      },
    });
    await onGoToStep(7);
  }

  useEffect(() => {
    if (!batchRunning && pauseRequested) {
      setPauseRequested(false);
    }
    if (!batchRunning && advanceAfterPause) {
      setAdvanceAfterPause(false);
      if (selectedCount > 0) {
        void proceedToStep7(allSelected);
      }
    }
  }, [batchRunning, advanceAfterPause, pauseRequested, selectedCount, allSelected]);

  async function handleStartBatch() {
    setError(null);
    setNotice(null);
    try {
      await api.startImagesBatch(project.id);
      await onRefreshProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start image batch.');
    }
  }

  async function handleGenerateOne(sceneId: string, optionCount?: number) {
    setBusySceneId(sceneId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.generateSceneImages(project.id, sceneId, optionCount);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Image generation failed.');
      }
    } finally {
      setBusySceneId(null);
    }
  }

  async function commitSelectOption(sceneId: string, optionId: string, markOutdated: boolean) {
    let next: Project = {
      ...project,
      scenes: project.scenes.map((s) =>
        s.id === sceneId ? { ...s, selectedImageId: optionId, outdatedFlags: { ...s.outdatedFlags, image: false } } : s,
      ),
    };
    if (markOutdated) {
      next = applyOutdatedFlags(next, 'selected_image', { sceneId });
    }
    if (next.scenes.every((s) => Boolean(s.selectedImageId))) {
      next.stepStatuses[6] = 'complete';
    }
    await onSaveProject(next);
  }

  function handleSelectOption(scene: Scene, optionId: string) {
    if (scene.selectedImageId === optionId) return;
    const impact = computeImpactPreview(project, 'selected_image', { sceneId: scene.id });
    if (impact) {
      setPendingSelect({ sceneId: scene.id, optionId, impact });
      return;
    }
    void commitSelectOption(scene.id, optionId, false);
  }

  async function handleCopyPrompt(scene: Scene) {
    await navigator.clipboard.writeText(scene.imagePrompt);
    setCopiedId(scene.id);
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 text-xs text-slate-600">
          <p className="text-sm font-semibold text-slate-900">
            Scene Keyframes ·{' '}
            <span className="font-mono-tabular">
              {project.scenes.filter((s) => Boolean(s.selectedImageId)).length} / {project.scenes.length} picked
            </span>
          </p>
          <p>
            Remaining batch: <span className="font-mono-tabular">{totalImagesPlanned}</span> stills (
            {remainingCount} scenes × {project.imageOptionCount} options) · 0 Flow credits via Flow (or ~$0.02/still if Gemini fallback)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-slate-700">
            <span>Options/scene:</span>
            <select
              value={project.imageOptionCount}
              onChange={(e) =>
                void onSaveProject({ ...project, imageOptionCount: Number(e.target.value) })
              }
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleStartBatch}
            disabled={project.job.running || remainingCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            {project.job.running && project.job.taskType === 'scene_images' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-white" />
            )}
            <span>
              {remainingCount === 0 ? 'All Scenes Generated' : `Generate Remaining (${remainingCount})`}
            </span>
          </button>

          {isPartialReady && !batchRunning && (
            <button
              type="button"
              onClick={() => void proceedToStep7(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 whitespace-nowrap"
            >
              <span>Continue to Video ({selectedCount}/{project.scenes.length})</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {batchRunning && (
        <div className="rounded-xl border border-slate-300 bg-white p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-slate-900">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-900 shrink-0" />
              <span>
                {advanceAfterPause
                  ? 'Pausing after current scene, then moving to Video Prompts...'
                  : isPausing
                    ? 'Pausing cleanly after current scene...'
                    : project.job.currentLabel || 'Generating scene images...'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tabular text-slate-600 mr-1">
                {project.job.completedUnits} / {project.job.totalUnits} scenes ({batchPct}%)
              </span>
              <button
                type="button"
                disabled={isPausing}
                onClick={async () => {
                  setPauseRequested(true);
                  await api.stopJob(project.id);
                  await onRefreshProject();
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                <Pause className="h-3 w-3" />
                {isPausing ? 'Pausing...' : 'Pause'}
              </button>
              {selectedCount > 0 && !allSelected && (
                <button
                  type="button"
                  disabled={advanceAfterPause}
                  onClick={async () => {
                    setPauseRequested(true);
                    setAdvanceAfterPause(true);
                    await api.stopJob(project.id);
                    await onRefreshProject();
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 text-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-800 disabled:opacity-50"
                >
                  <span>
                    {advanceAfterPause
                      ? 'Moving to Video...'
                      : `Pause & Continue with ${selectedCount} Scene${selectedCount === 1 ? '' : 's'}`}
                  </span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-slate-900 transition-all duration-300"
              style={{ width: `${Math.max(4, batchPct)}%` }}
            />
          </div>
        </div>
      )}

      {project.job.pausedReason && project.job.taskType === 'scene_images' && !project.job.running && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
          <span>{project.job.pausedReason}</span>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleStartBatch}
              className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-900 font-medium hover:bg-slate-100"
            >
              Resume Remaining
            </button>
            {isPartialReady && (
              <button
                type="button"
                onClick={() => void proceedToStep7(false)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800"
              >
                <span>Continue with {selectedCount} Scene{selectedCount === 1 ? '' : 's'} (Pilot Run)</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      <LiveFailoverBanner
        active={Boolean(busySceneId) || batchRunning}
        label={
          batchRunning
            ? project.job.currentLabel || 'Generating batch scene images...'
            : 'Generating scene image options...'
        }
        hasError={Boolean(error)}
        onStop={() => {
          abortAllActiveRequests();
          if (batchRunning) {
            setPauseRequested(true);
            void api.stopJob(project.id).then(() => onRefreshProject());
          }
        }}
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

      <div className="space-y-4">
        {project.scenes.map((scene) => {
          const isBatchActiveScene =
            batchRunning && Boolean(project.job.currentLabel?.includes(`Scene ${scene.index} `));
          const isBusy = busySceneId === scene.id || isBatchActiveScene;
          return (
            <div
              key={scene.id}
              className={`border rounded-xl p-4 space-y-3 transition-colors ${
                isBusy ? 'border-slate-900 bg-slate-50/60' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono-tabular text-xs font-semibold text-slate-500">
                    Scene {String(scene.index).padStart(2, '0')}
                  </span>{' '}
                  <span className="text-sm font-semibold text-slate-900">{scene.title}</span>
                  {isBusy && (
                    <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-slate-700">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Generating...
                    </span>
                  )}
                  {scene.outdatedFlags.image && (
                    <span className="ml-2 text-xs font-medium text-amber-700">Outdated</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyPrompt(scene)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    <Copy className="h-3 w-3" />
                    <span>{copiedId === scene.id ? 'Copied' : 'Copy'}</span>
                  </button>
                  {scene.imageOptions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleGenerateOne(scene.id, 1)}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Plus className="h-3 w-3" />
                      Add Option
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleGenerateOne(scene.id)}
                    disabled={isBusy}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 text-white px-3 py-1 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    <span>{scene.imageOptions.length > 0 ? 'Regen All' : 'Generate'}</span>
                  </button>
                  {busySceneId === scene.id && (
                    <button
                      type="button"
                      onClick={() => abortAllActiveRequests()}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-100"
                    >
                      <Square className="h-3 w-3 fill-amber-950" />
                      <span>Stop</span>
                    </button>
                  )}
                </div>
              </div>

              <textarea
                rows={2}
                defaultValue={scene.imagePrompt}
                onBlur={(e) => {
                  if (e.target.value !== scene.imagePrompt) {
                    void onSaveProject({
                      ...project,
                      scenes: project.scenes.map((s) =>
                        s.id === scene.id ? { ...s, imagePrompt: e.target.value } : s,
                      ),
                    });
                  }
                }}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800"
              />

              {scene.imageOptions.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {scene.imageOptions.map((opt) => {
                    const selected = scene.selectedImageId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectOption(scene, opt.id)}
                        className={`rounded-lg border overflow-hidden text-left transition-colors ${
                          selected
                            ? 'border-slate-900 ring-2 ring-slate-900/15'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <div
                          className={`bg-slate-100 ${
                            project.setup.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-video'
                          }`}
                        >
                          <img
                            src={opt.url}
                            alt={`Scene ${scene.index}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="px-2.5 py-1.5 flex items-center justify-between text-xs">
                          <span className="truncate text-slate-600">{opt.accountName || 'Flow'}</span>
                          {selected && <Check className="h-3.5 w-3.5 text-emerald-700 shrink-0" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {scene.imageHistory.length > 0 && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <History className="h-3.5 w-3.5" />
                  <span>{scene.imageHistory.length} prior version(s) ·</span>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = scene.imageHistory[0];
                      void onSaveProject({
                        ...project,
                        scenes: project.scenes.map((s) =>
                          s.id === scene.id
                            ? {
                                ...s,
                                imageOptions: [prev, ...s.imageOptions.filter((o) => o.id !== prev.id)],
                                selectedImageId: prev.id,
                              }
                            : s,
                        ),
                      });
                    }}
                    className="font-medium text-slate-800 hover:underline"
                  >
                    Revert to previous
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-100">
        <div className="text-xs text-slate-500">
          {isPartialReady ? (
            <span>
              Pilot option: continue to video generation now with the{' '}
              <span className="font-semibold text-slate-800">
                {selectedCount} of {project.scenes.length}
              </span>{' '}
              generated scene{selectedCount === 1 ? '' : 's'}, and come back anytime to finish the rest.
            </span>
          ) : !allSelected ? (
            <span>Generate at least 1 scene image to continue to video prompts.</span>
          ) : (
            <span>All {project.scenes.length} scene keyframes selected.</span>
          )}
        </div>

        {allSelected ? (
          <button
            type="button"
            onClick={() => void proceedToStep7(true)}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
          >
            <span>Continue to Video Prompts</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : batchRunning && selectedCount > 0 ? (
          <button
            type="button"
            disabled={advanceAfterPause}
            onClick={async () => {
              setPauseRequested(true);
              setAdvanceAfterPause(true);
              await api.stopJob(project.id);
              await onRefreshProject();
            }}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            <span>
              {advanceAfterPause
                ? 'Pausing after current scene...'
                : `Pause & Continue with ${selectedCount} Scene${selectedCount === 1 ? '' : 's'}`}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            disabled={selectedCount === 0}
            onClick={() => void proceedToStep7(false)}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            <span>
              {selectedCount > 0
                ? `Continue with ${selectedCount} Generated Scene${selectedCount === 1 ? '' : 's'} (Pilot Run)`
                : 'Continue to Video Prompts'}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>

      <ImpactDialog
        open={Boolean(pendingSelect)}
        title="Changing Starting Image Affects Rendered Video"
        impact={pendingSelect?.impact ?? null}
        onCancel={() => setPendingSelect(null)}
        onApplyMarkOutdated={async () => {
          if (!pendingSelect) return;
          const { sceneId, optionId } = pendingSelect;
          setPendingSelect(null);
          await commitSelectOption(sceneId, optionId, true);
        }}
      />
    </div>
  );
}
