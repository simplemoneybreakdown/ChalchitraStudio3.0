import { CheckCircle2, Loader2, Play, ShieldCheck, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { GeminiVoice, Project, StepId } from '../../types.ts';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';
import { VoiceControl } from '../VoiceControl.tsx';

interface Step08PilotProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: StepId) => Promise<void>;
}

export function Step08Pilot({ project, onSaveProject, onGoToStep }: Step08PilotProps) {
  const eligibleScenes = project.scenes.filter((s) => Boolean(s.selectedImageId));
  const selectableScenes = eligibleScenes.length > 0 ? eligibleScenes : project.scenes;
  const isPartialRun = eligibleScenes.length > 0 && eligibleScenes.length < project.scenes.length;

  const [selectedSceneId, setSelectedSceneId] = useState(
    project.pilot.sceneId || selectableScenes[0]?.id || '',
  );
  const [running, setRunning] = useState(false);
  const [approving, setApproving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const valid = selectableScenes.some((s) => s.id === selectedSceneId);
    if (!valid && selectableScenes[0]?.id) {
      setSelectedSceneId(selectableScenes[0].id);
    }
  }, [selectableScenes, selectedSceneId]);

  const pilotScene = selectableScenes.find((s) => s.id === selectedSceneId) ?? selectableScenes[0];
  const remainingScenes = Math.max(
    0,
    eligibleScenes.filter((s) => !s.videoClip || Boolean(s.outdatedFlags.video)).length,
  );
  const remainingCredits = remainingScenes * 10;

  async function handleRunPilot() {
    if (!pilotScene) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.runPilot(project.id, pilotScene.id);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Pilot run failed.');
      }
    } finally {
      setRunning(false);
    }
  }

  async function handleApproveAndEnterStep9() {
    setApproving(true);
    setError(null);
    try {
      const res = await api.approvePilot(project.id);
      await onSaveProject(res.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve pilot.');
    } finally {
      setApproving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-600">
          <p className="text-sm font-semibold text-slate-900">
            Pilot Gate (Single-Scene Validation)
            {isPartialRun && (
              <span className="ml-2 font-mono-tabular text-xs font-medium text-amber-800">
                · {eligibleScenes.length} of {project.scenes.length} scenes ready
              </span>
            )}
          </p>
          <p className="mt-0.5">
            Tests 1 × 5s Flow clip (cheapest model: Omni 1.2 Flash 360p, ~10 cr) + Gemini 3.8 Flash-Lite TTS voiceover + FFmpeg sync before batch spend.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            value={pilotScene?.id || ''}
            onChange={(e) => setSelectedSceneId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
          >
            {selectableScenes.map((s) => (
              <option key={s.id} value={s.id}>
                Scene {String(s.index).padStart(2, '0')} — {s.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleRunPilot}
            disabled={running || !pilotScene || eligibleScenes.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-white" />}
            <span>{running ? 'Rendering Pilot...' : 'Run Pilot Test (~10 cr)'}</span>
          </button>
          {running && (
            <button
              type="button"
              onClick={() => abortAllActiveRequests()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 px-3.5 py-2 text-xs font-medium hover:bg-amber-100 whitespace-nowrap"
            >
              <Square className="h-3 w-3 fill-amber-950" />
              <span>Stop</span>
            </button>
          )}
        </div>
      </div>

      <LiveFailoverBanner
        active={running}
        label="Rendering 5s pilot video & voiceover..."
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

      {/* Pilot Preview & Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
          <h2 className="text-sm font-semibold text-slate-900">Synced Pilot Clip Preview</h2>
          {project.pilot.syncedClipUrl ? (
            <video
              key={project.pilot.syncedClipUrl}
              src={project.pilot.syncedClipUrl}
              controls
              className="w-full rounded-lg border border-slate-200 bg-slate-950 max-h-[360px]"
            />
          ) : (
            <div className="aspect-video rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-xs text-slate-500 p-6 text-center">
              Click "Run Pilot Test" to render Scene {pilotScene?.index ?? 1} with Flow + Gemini TTS and inspect the synced result here.
            </div>
          )}

          {pilotScene && (
            <div className="space-y-2 pt-2">
              <label className="block text-xs text-slate-500">Pilot Scene Video Prompt</label>
              <textarea
                rows={2}
                defaultValue={pilotScene.videoPrompt}
                onBlur={(e) => {
                  if (e.target.value !== pilotScene.videoPrompt) {
                    void onSaveProject({
                      ...project,
                      scenes: project.scenes.map((s) =>
                        s.id === pilotScene.id ? { ...s, videoPrompt: e.target.value } : s,
                      ),
                    });
                  }
                }}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs pt-1">
            <span className="text-slate-400">Jump back to adjust:</span>
            <button type="button" onClick={() => void onGoToStep(2)} className="text-slate-700 hover:underline">
              Visual Style
            </button>
            <button type="button" onClick={() => void onGoToStep(5)} className="text-slate-700 hover:underline">
              Character Sheet
            </button>
            <button type="button" onClick={() => void onGoToStep(6)} className="text-slate-700 hover:underline">
              Scene Images
            </button>
          </div>
        </div>

        {/* Voice Adjustment inside Pilot */}
        <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
          <h2 className="text-sm font-semibold text-slate-900">Fine-Tune Voice Before Full Run</h2>
          <VoiceControl
            voice={project.setup.voice}
            deliveryStyle={project.setup.deliveryStyle}
            onChangeVoice={(voice: GeminiVoice) =>
              void onSaveProject({ ...project, setup: { ...project.setup, voice } })
            }
            onChangeDelivery={(deliveryStyle) =>
              void onSaveProject({ ...project, setup: { ...project.setup, deliveryStyle } })
            }
          />
        </div>
      </div>

      {/* Mandatory Gate to Step 09 */}
      <div className="border border-slate-200 bg-slate-50 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-600">
          {project.pilot.approved ? (
            <p className="text-sm font-semibold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4" />
              Pilot Approved — Full Video Generation Unlocked
            </p>
          ) : (
            <p className="text-sm font-semibold text-slate-900">
              Remaining Batch Cost Estimate: <span className="font-mono-tabular">~{remainingCredits} Flow credits</span> ({remainingScenes} clips)
            </p>
          )}
          <p className="mt-0.5">
            Step 09 stays locked until you approve this pilot check.
          </p>
        </div>

        <button
          type="button"
          onClick={handleApproveAndEnterStep9}
          disabled={approving || !project.pilot.syncedClipUrl}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 text-white px-5 py-2.5 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
        >
          <ShieldCheck className="h-4 w-4" />
          <span>{approving ? 'Approving...' : 'Approve & Generate Full Video'}</span>
        </button>
      </div>
    </div>
  );
}
