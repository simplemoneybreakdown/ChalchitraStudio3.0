import { ArrowRight, CheckCircle2, Loader2, Play, RefreshCw, Square, AlertCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { Project, Scene } from '../../types.ts';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';

interface Step09FullVideoProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onRefreshProject: () => Promise<void>;
  onGoToStep: (step: 10) => Promise<void>;
}

export function Step09FullVideo({
  project,
  onSaveProject,
  onRefreshProject,
  onGoToStep,
}: Step09FullVideoProps) {
  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [previewSceneId, setPreviewSceneId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const eligibleScenes = project.scenes.filter((s) => Boolean(s.selectedImageId));
  const pendingImageScenes = project.scenes.filter((s) => !s.selectedImageId);
  const isPartialRun = eligibleScenes.length > 0 && pendingImageScenes.length > 0;
  const readyCount = eligibleScenes.filter((s) => Boolean(s.videoClip) && !s.outdatedFlags.video).length;
  const remainingCount = eligibleScenes.length - readyCount;
  const allReady = eligibleScenes.length > 0 && remainingCount === 0;
  const canContinuePartial = !allReady && readyCount > 0 && !project.job.running;

  async function handleStartOrResumeBatch() {
    setError(null);
    setNotice(null);
    try {
      await api.startVideosBatch(project.id);
      await onRefreshProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start video batch.');
    }
  }

  async function handleRegenerateSingle(sceneId: string) {
    setBusySceneId(sceneId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.generateSceneVideo(project.id, sceneId);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
        await onRefreshProject();
      } else {
        setError(err instanceof Error ? err.message : 'Scene video generation failed.');
      }
    } finally {
      setBusySceneId(null);
    }
  }

  function statusBadge(scene: Scene) {
    if (scene.status === 'generating' || busySceneId === scene.id) {
      return <span className="text-xs font-medium text-amber-700">Generating</span>;
    }
    if (scene.status === 'failed') {
      return <span className="text-xs font-medium text-red-700">Failed</span>;
    }
    if (scene.videoClip) {
      return (
        <span className="text-xs font-medium text-emerald-700">
          {scene.outdatedFlags.video ? 'Outdated' : 'Ready'}
        </span>
      );
    }
    return <span className="text-xs text-slate-400">Pending</span>;
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 text-xs text-slate-600">
          <p className="text-sm font-semibold text-slate-900">
            5-Second Clip Batch ·{' '}
            <span className="font-mono-tabular">
              {readyCount} of {eligibleScenes.length} ready
            </span>
            {isPartialRun && (
              <span className="ml-2 text-xs font-medium text-amber-800">
                (Pilot / partial: {pendingImageScenes.length} awaiting Step 06 images)
              </span>
            )}
          </p>
          <p>
            Auto-selects cheapest 5s Flow model (<span className="font-mono">Omni 1.2 Flash · 360p</span>) anchored on each scene's starting image with failover.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {project.job.running && project.job.taskType === 'full_video' ? (
            <button
              type="button"
              onClick={async () => {
                await api.stopJob(project.id);
                await onRefreshProject();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 px-4 py-2 text-xs font-medium hover:bg-amber-100"
            >
              <Square className="h-3.5 w-3.5 fill-amber-950" />
              Stop Batch
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartOrResumeBatch}
              disabled={!project.pilot.approved || remainingCount === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>
                {remainingCount === 0
                  ? 'All Clips Ready'
                  : readyCount > 0
                    ? `Resume (${remainingCount} left)`
                    : `Generate ${remainingCount} Clips (~${remainingCount * 10} cr)`}
              </span>
            </button>
          )}
        </div>
      </div>

      {isPartialRun && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          Generating video clips for the <span className="font-semibold">{eligibleScenes.length}</span> scene
          {eligibleScenes.length === 1 ? '' : 's'} with Step 06 images. You can return to Step 06 later to
          generate the remaining {pendingImageScenes.length} scene{pendingImageScenes.length === 1 ? '' : 's'}.
        </div>
      )}

      {!project.job.running && project.job.pausedReason && project.job.taskType === 'full_video' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" />
            <span>{project.job.pausedReason}</span>
          </div>
          <button
            type="button"
            onClick={handleStartOrResumeBatch}
            className="px-3 py-1.5 rounded-md bg-slate-900 text-white font-medium shrink-0"
          >
            Resume
          </button>
        </div>
      )}

      <LiveFailoverBanner
        active={Boolean(busySceneId) || (project.job.running && project.job.taskType === 'full_video')}
        label={
          project.job.running && project.job.taskType === 'full_video'
            ? project.job.currentLabel || 'Rendering 5s video clips...'
            : 'Rendering 5s scene video clip...'
        }
        hasError={Boolean(error)}
        onStop={() => {
          abortAllActiveRequests();
          if (project.job.running && project.job.taskType === 'full_video') {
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

      <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 bg-white">
        {eligibleScenes.map((scene) => (
          <div key={scene.id} className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono-tabular text-xs font-semibold text-slate-500">
                    {String(scene.index).padStart(2, '0')}
                  </span>
                  <span className="text-sm font-medium text-slate-900 truncate">{scene.title}</span>
                  {statusBadge(scene)}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {scene.videoClip
                    ? `${scene.videoClip.model || 'Omni 1.2 Flash'} · ${scene.videoClip.accountName || 'Flow'}`
                    : scene.error || 'Waiting in queue'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {scene.videoClip && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewSceneId(previewSceneId === scene.id ? null : scene.id)
                    }
                    className="px-2.5 py-1 rounded-md border border-slate-200 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    {previewSceneId === scene.id ? 'Hide Clip' : 'Preview'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRegenerateSingle(scene.id)}
                  disabled={busySceneId === scene.id}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {busySceneId === scene.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  <span>{busySceneId === scene.id ? 'Rendering...' : scene.videoClip ? 'Regenerate' : 'Generate'}</span>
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

            {previewSceneId === scene.id && scene.videoClip && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <video
                  src={scene.videoClip.url}
                  controls
                  className="w-full rounded-lg border border-slate-200 bg-slate-950 max-h-56"
                />
                <div className="space-y-2">
                  <label className="block text-xs text-slate-500">Edit Motion Prompt & Regenerate</label>
                  <textarea
                    rows={3}
                    defaultValue={scene.videoPrompt}
                    onBlur={(e) => {
                      if (e.target.value !== scene.videoPrompt) {
                        void onSaveProject({
                          ...project,
                          scenes: project.scenes.map((s) =>
                            s.id === scene.id ? { ...s, videoPrompt: e.target.value } : s,
                          ),
                        });
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        ))}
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

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
        <span className="text-xs text-slate-500">
          {canContinuePartial
            ? `${readyCount} of ${eligibleScenes.length} eligible clip(s) rendered — you can stitch these now or finish remaining clips.`
            : ''}
        </span>
        <button
          type="button"
          disabled={!allReady && !canContinuePartial}
          onClick={async () => {
            await onSaveProject({
              ...project,
              stepStatuses: {
                ...project.stepStatuses,
                9: allReady && !isPartialRun ? 'complete' : project.stepStatuses[9] === 'not_started' ? 'active' : project.stepStatuses[9],
                10: project.stepStatuses[10] === 'not_started' ? 'active' : project.stepStatuses[10],
              },
            });
            await onGoToStep(10);
          }}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>
            {canContinuePartial
              ? `Continue with ${readyCount} Clip${readyCount === 1 ? '' : 's'} to Stitch & Export`
              : 'Continue to Narration, Stitch & Export'}
          </span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
