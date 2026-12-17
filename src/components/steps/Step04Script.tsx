import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { applyOutdatedFlags, computeImpactPreview } from '../../lib/dependencies.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { ImpactPreview, Project, Scene, TextAnalysisModel } from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';
import { TextModelSelect } from '../TextModelSelect.tsx';

interface Step04ScriptProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: 5) => Promise<void>;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function Step04Script({ project, onSaveProject, onGoToStep }: Step04ScriptProps) {
  const [model, setModel] = useState<TextAnalysisModel>('gemini-3.5-flash-lite');
  const [generating, setGenerating] = useState(false);
  const [regenSceneId, setRegenSceneId] = useState<string | null>(null);
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingSceneEdit, setPendingSceneEdit] = useState<{
    sceneId: string;
    patch: Partial<Scene>;
    impact: ImpactPreview;
  } | null>(null);

  const totalSec = project.scenes.reduce((sum, s) => sum + s.durationSec, 0);
  const targetSec = project.setup.targetLengthSec;
  const estCost =
    model === 'gemini-4-hydrogen'
      ? Number((0.02 + Math.ceil(targetSec / 5) * 0.001).toFixed(2))
      : Number((0.003 + Math.ceil(targetSec / 5) * 0.0003).toFixed(3));

  async function handleGenerateScript() {
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.generateScript(project.id, model);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Script generation failed.');
      }
    } finally {
      setGenerating(false);
    }
  }

  async function commitScenePatch(sceneId: string, patch: Partial<Scene>, markOutdated: boolean) {
    let next: Project = {
      ...project,
      scenes: project.scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s)),
    };
    if (markOutdated) {
      next = applyOutdatedFlags(next, 'scene_text', { sceneId });
    }
    await onSaveProject(next);
  }

  function handleSceneFieldChange(scene: Scene, patch: Partial<Scene>) {
    const affectsAssets =
      (patch.narration !== undefined && patch.narration !== scene.narration) ||
      (patch.storyboard !== undefined && patch.storyboard !== scene.storyboard);

    if (affectsAssets) {
      const impact = computeImpactPreview(project, 'scene_text', { sceneId: scene.id });
      if (impact) {
        setPendingSceneEdit({ sceneId: scene.id, patch, impact });
        return;
      }
    }
    void commitScenePatch(scene.id, patch, false);
  }

  async function handleRegenerateScene(sceneId: string) {
    setRegenSceneId(sceneId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.regenerateScene(project.id, sceneId, undefined, model);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not regenerate scene.');
      }
    } finally {
      setRegenSceneId(null);
    }
  }

  async function handleAddScene(chapterId: string) {
    const newScene: Scene = {
      id: `sc-${Date.now().toString(36)}`,
      index: project.scenes.length + 1,
      chapterId,
      title: `Scene ${project.scenes.length + 1}`,
      durationSec: 5,
      narration: 'Add concise 12-word voiceover narration here.',
      storyboard: 'Describe a distinct visual for this 5-second beat.',
      characterIds: [],
      imagePrompt: 'Describe the key still frame.',
      imageOptions: [],
      imageHistory: [],
      videoPrompt: 'Describe smooth 5-second motion.',
      videoHistory: [],
      audioHistory: [],
      status: 'pending',
      outdatedFlags: {},
    };
    const nextScenes = [...project.scenes, newScene].map((s, idx) => ({ ...s, index: idx + 1 }));
    await onSaveProject({ ...project, scenes: nextScenes });
  }

  async function handleDeleteScene(sceneId: string) {
    const nextScenes = project.scenes
      .filter((s) => s.id !== sceneId)
      .map((s, idx) => ({ ...s, index: idx + 1 }));
    await onSaveProject({ ...project, scenes: nextScenes });
  }

  async function handleMoveScene(sceneId: string, delta: -1 | 1) {
    const idx = project.scenes.findIndex((s) => s.id === sceneId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= project.scenes.length) return;
    const copy = [...project.scenes];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    const reindexed = copy.map((s, i) => ({ ...s, index: i + 1 }));
    await onSaveProject({ ...project, scenes: reindexed });
  }

  return (
    <div className="space-y-6">
      {/* Top Action & Duration Meter */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3 text-sm">
            <span className="font-semibold text-slate-900">
              {project.scenes.length} Scenes ·{' '}
              <span className="font-mono-tabular">
                {totalSec}s / {targetSec}s target
              </span>
            </span>
            {project.scenes.length > 0 && Math.abs(totalSec - targetSec) <= 5 ? (
              <span className="text-xs text-emerald-700 font-medium">On target</span>
            ) : project.scenes.length > 0 ? (
              <span className="text-xs text-amber-700 font-medium">
                {totalSec > targetSec ? `+${totalSec - targetSec}s over` : `${targetSec - totalSec}s under`}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-slate-500">
            Every scene is ≤5s (~12–15 words) with a new visual at every cut. Est. script generation: ~${estCost.toFixed(2)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <TextModelSelect
            value={model}
            onChange={setModel}
            disabled={generating || Boolean(regenSceneId)}
            ariaLabel="Script generation model"
          />
          <button
            type="button"
            onClick={handleGenerateScript}
            disabled={generating}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 text-white px-4 py-2 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            <span>{project.scenes.length > 0 ? 'Rebuild Full Script' : 'Generate Script & Storyboard'}</span>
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
        active={generating || Boolean(regenSceneId)}
        label={generating ? 'Generating script & storyboard...' : 'Regenerating scene...'}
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

      {project.scenes.length > 0 && (
        <>
          {/* Video Title, Hook, Arc */}
          <div className="border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Working Video Title</label>
              <input
                type="text"
                value={project.videoTitle}
                onChange={(e) => void onSaveProject({ ...project, videoTitle: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Opening Hook</label>
                <textarea
                  rows={2}
                  value={project.openingHook}
                  onChange={(e) => void onSaveProject({ ...project, openingHook: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Narrative Arc</label>
                <textarea
                  rows={2}
                  value={project.narrativeArc}
                  onChange={(e) => void onSaveProject({ ...project, narrativeArc: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                />
              </div>
            </div>
          </div>

          {/* Collapsible Chapters & Scenes */}
          <div className="space-y-4">
            {project.chapters.map((chapter) => {
              const chapterScenes = project.scenes.filter((s) => s.chapterId === chapter.id);
              const collapsed = Boolean(collapsedChapters[chapter.id]);
              return (
                <div key={chapter.id} className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedChapters({ ...collapsedChapters, [chapter.id]: !collapsed })
                      }
                      className="flex items-center gap-2 text-left min-w-0"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                      )}
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {chapter.title}
                      </span>
                      <span className="text-xs text-slate-500 font-mono-tabular shrink-0">
                        · {chapterScenes.length} scenes
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleAddScene(chapter.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-300 bg-white rounded-md px-2.5 py-1"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Scene
                    </button>
                  </div>

                  {!collapsed && (
                    <div className="divide-y divide-slate-200">
                      {chapterScenes.map((scene) => {
                        const words = wordCount(scene.narration);
                        const fits5s = words <= 16;
                        return (
                          <div key={scene.id} className="p-4 space-y-3 bg-white">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
                                <span className="font-mono-tabular text-xs font-semibold text-slate-500">
                                  Scene {String(scene.index).padStart(2, '0')}
                                </span>
                                <input
                                  type="text"
                                  defaultValue={scene.title}
                                  onBlur={(e) => {
                                    if (e.target.value !== scene.title) {
                                      void commitScenePatch(scene.id, { title: e.target.value }, false);
                                    }
                                  }}
                                  className="flex-1 rounded-md border border-slate-200 px-2.5 py-1 text-sm font-medium text-slate-900"
                                />
                                <span
                                  className={`text-xs font-mono-tabular ${
                                    fits5s ? 'text-emerald-700' : 'text-amber-700 font-medium'
                                  }`}
                                >
                                  {words}w · {fits5s ? `Fits ${scene.durationSec}s` : 'Trim for 5s'}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleRegenerateScene(scene.id)}
                                  disabled={regenSceneId === scene.id}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
                                  title="Regenerate scene"
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${
                                      regenSceneId === scene.id ? 'animate-spin' : ''
                                    }`}
                                  />
                                  {regenSceneId === scene.id ? 'Regen...' : 'Regen'}
                                </button>
                                {regenSceneId === scene.id && (
                                  <button
                                    type="button"
                                    onClick={() => abortAllActiveRequests()}
                                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-950 hover:bg-amber-100"
                                  >
                                    <Square className="h-3 w-3 fill-amber-950" />
                                    Stop
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleMoveScene(scene.id, -1)}
                                  className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
                                  title="Move up"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveScene(scene.id, 1)}
                                  className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
                                  title="Move down"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteScene(scene.id)}
                                  className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50"
                                  title="Delete scene"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">
                                  Voiceover Narration (~12–15 words)
                                </label>
                                <textarea
                                  rows={2}
                                  defaultValue={scene.narration}
                                  onBlur={(e) => {
                                    if (e.target.value !== scene.narration) {
                                      handleSceneFieldChange(scene, { narration: e.target.value });
                                    }
                                  }}
                                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">
                                  On-Screen Storyboard Visual
                                </label>
                                <textarea
                                  rows={2}
                                  defaultValue={scene.storyboard}
                                  onBlur={(e) => {
                                    if (e.target.value !== scene.storyboard) {
                                      handleSceneFieldChange(scene, {
                                        storyboard: e.target.value,
                                        imagePrompt: `${e.target.value}. Framing: ${project.styleGuide.framing}.`,
                                      });
                                    }
                                  }}
                                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                                />
                              </div>
                            </div>

                            {project.characters.length > 0 && (
                              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                                <span className="text-slate-400">Characters in scene:</span>
                                {project.characters.map((ch) => {
                                  const checked = scene.characterIds.includes(ch.id);
                                  return (
                                    <label key={ch.id} className="inline-flex items-center gap-1 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) => {
                                          const nextIds = e.target.checked
                                            ? [...scene.characterIds, ch.id]
                                            : scene.characterIds.filter((id) => id !== ch.id);
                                          void commitScenePatch(scene.id, { characterIds: nextIds }, false);
                                        }}
                                        className="rounded border-slate-300"
                                      />
                                      <span>{ch.name}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={async () => {
                await onSaveProject({
                  ...project,
                  stepStatuses: { ...project.stepStatuses, 4: 'complete' },
                });
                await onGoToStep(5);
              }}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
            >
              <span>Continue to Character Sheet</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </>
      )}

      <ImpactDialog
        open={Boolean(pendingSceneEdit)}
        title="Scene Edit Affects Downstream Assets"
        impact={pendingSceneEdit?.impact ?? null}
        onCancel={() => setPendingSceneEdit(null)}
        onApplyMarkOutdated={async () => {
          if (!pendingSceneEdit) return;
          const { sceneId, patch } = pendingSceneEdit;
          setPendingSceneEdit(null);
          await commitScenePatch(sceneId, patch, true);
        }}
      />
    </div>
  );
}
