import { Check, Copy, Download, Film, Loader2, RefreshCw, Sparkles, Square } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { Project, TextAnalysisModel } from '../../types.ts';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';
import { TextModelSelect } from '../TextModelSelect.tsx';

interface Step10StitchPublishProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onRefreshProject: () => Promise<void>;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function Step10StitchPublish({
  project,
  onSaveProject,
  onRefreshProject,
}: Step10StitchPublishProps) {
  const [restitching, setRestitching] = useState(false);
  const [genPub, setGenPub] = useState(false);
  const [pubModel, setPubModel] = useState<TextAnalysisModel>('gemini-3.5-flash-lite');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stitchableScenes = project.scenes.filter((s) => Boolean(s.videoClip?.url));
  const activeScenes = stitchableScenes.length > 0 ? stitchableScenes : project.scenes;
  const isPartialRun = stitchableScenes.length > 0 && stitchableScenes.length < project.scenes.length;
  const audioReadyCount = activeScenes.filter((s) => Boolean(s.audioClip) && !s.outdatedFlags.audio).length;
  const estTtsCost = Number((activeScenes.length * 0.005).toFixed(2));

  const batchRunning = project.job.running && project.job.taskType === 'narration_stitch';

  async function handleRunNarrationAndStitch() {
    setError(null);
    setNotice(null);
    try {
      await api.startStitch(project.id);
      await onRefreshProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start narration and stitch.');
    }
  }

  async function handleRestitchFree() {
    setRestitching(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.restitchFree(project.id);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Re-stitch failed.');
      }
    } finally {
      setRestitching(false);
    }
  }

  async function handleGeneratePublishing() {
    setGenPub(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.generatePublishing(project.id, pubModel);
      await onSaveProject(res.project);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not generate publishing details.');
      }
    } finally {
      setGenPub(false);
    }
  }

  async function handleSkipAndFinish() {
    await onSaveProject({
      ...project,
      stepStatuses: { ...project.stepStatuses, 10: 'complete' },
      publishing: { ...project.publishing, skipped: true },
    });
  }

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1500);
  }

  const fullNarrationText = activeScenes
    .map((s) => `Scene ${String(s.index).padStart(2, '0')} (${s.title}): ${s.narration}`)
    .join('\n');

  const fullScriptText = [
    `Title: ${project.videoTitle || project.name}`,
    `Hook: ${project.openingHook}`,
    `Arc: ${project.narrativeArc}`,
    '',
    ...activeScenes.map(
      (s) =>
        `Scene ${String(s.index).padStart(2, '0')} [${s.durationSec}s] — ${s.title}\nNarration: ${s.narration}\nVisual: ${s.storyboard}\n`,
    ),
  ].join('\n');

  return (
    <div className="space-y-8">
      {/* Narration & Stitch Controls */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-600 space-y-1">
          <p className="text-sm font-semibold text-slate-900">
            Voiceover & MP4 Stitch ·{' '}
            <span className="font-mono-tabular">
              {audioReadyCount}/{activeScenes.length} voice clips ready
            </span>
            {isPartialRun && (
              <span className="ml-2 text-xs font-medium text-amber-800">
                (Pilot / partial: {stitchableScenes.length} of {project.scenes.length} scenes)
              </span>
            )}
          </p>
          <p>
            Sync rule: trims 5s clip if longer than narration, slows clip if shorter (no slowdown limit, no looping). TTS est.: ~${estTtsCost.toFixed(2)} · FFmpeg stitch: Free ($0.00).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeScenes.length > 0 && audioReadyCount === activeScenes.length && (
            <>
              <button
                type="button"
                onClick={handleRestitchFree}
                disabled={restitching}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${restitching ? 'animate-spin' : ''}`} />
                <span>{restitching ? 'Re-stitching...' : 'Re-stitch Only (Free)'}</span>
              </button>
              {restitching && (
                <button
                  type="button"
                  onClick={() => abortAllActiveRequests()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 px-3 py-2 text-xs font-medium hover:bg-amber-100"
                >
                  <Square className="h-3 w-3 fill-amber-950" />
                  <span>Stop</span>
                </button>
              )}
            </>
          )}
          {batchRunning ? (
            <button
              type="button"
              onClick={async () => {
                await api.stopJob(project.id);
                await onRefreshProject();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 px-4 py-2 text-xs font-medium hover:bg-amber-100"
            >
              <Square className="h-3.5 w-3.5 fill-amber-950" />
              <span>Stop Voice & Stitch</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRunNarrationAndStitch}
              disabled={project.job.running || stitchableScenes.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              <Film className="h-3.5 w-3.5" />
              <span>
                {isPartialRun
                  ? `Generate Voice & Stitch (${stitchableScenes.length} Scenes)`
                  : 'Generate Voice & Stitch MP4'}
              </span>
            </button>
          )}
        </div>
      </div>

      {isPartialRun && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          Pilot / Partial Export: Generating narration and stitching the{' '}
          <span className="font-semibold">{stitchableScenes.length}</span> rendered scene
          {stitchableScenes.length === 1 ? '' : 's'}. Scenes without rendered video clips are skipped until you
          finish them in Steps 06 and 09.
        </div>
      )}

      <LiveFailoverBanner
        active={genPub || restitching || batchRunning}
        label={
          batchRunning
            ? project.job.currentLabel || 'Generating voiceover & stitching MP4...'
            : restitching
              ? 'Syncing clips & re-stitching MP4...'
              : 'Generating YouTube publishing kit & thumbnail...'
        }
        hasError={Boolean(error)}
        onStop={() => {
          abortAllActiveRequests();
          if (batchRunning) {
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

      {/* Export Preview & Downloads */}
      {project.finalVideoUrl && (
        <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Finished MP4 Export</h2>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={project.finalVideoUrl}
                download={`${project.name.replace(/\s+/g, '_')}.mp4`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-3.5 py-2 text-xs font-medium hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download MP4
              </a>
              <button
                type="button"
                onClick={() => downloadTextFile(`${project.name}_script.txt`, fullScriptText)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                Script (.txt)
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(`${project.name}_narration.txt`, fullNarrationText)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                Narration (.txt)
              </button>
            </div>
          </div>

          <video
            key={project.finalVideoUrl}
            src={project.finalVideoUrl}
            controls
            className="w-full rounded-lg border border-slate-200 bg-slate-950 max-h-[460px]"
          />
        </div>
      )}

      {/* Per-scene sync status */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 text-xs font-semibold text-slate-800">
          Per-Scene Audio & Sync Timing
        </div>
        <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
          {activeScenes.map((sc) => (
            <div key={sc.id} className="px-4 py-2.5 flex items-center justify-between gap-4">
              <span className="truncate text-slate-800">
                <span className="font-mono-tabular text-slate-400">
                  {String(sc.index).padStart(2, '0')}
                </span>{' '}
                · {sc.title}
              </span>
              <span className="font-mono-tabular text-slate-600 shrink-0">
                {sc.audioDurationSec
                  ? `Audio ${sc.audioDurationSec}s (${sc.audioDurationSec <= 5 ? 'Trimmed' : 'Slowed'} from 5s)`
                  : 'Audio pending'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Optional & Skippable Publishing Details */}
      <div className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Publishing Details <span className="text-xs font-normal text-slate-500">· Optional</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Generates YouTube title options, description, and a matching{' '}
              <span className="font-mono-tabular">{project.setup.aspectRatio}</span> thumbnail (~$0.03 est.).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <TextModelSelect
              value={pubModel}
              onChange={setPubModel}
              disabled={genPub}
              ariaLabel="Publishing copy generation model"
            />
            <button
              type="button"
              onClick={handleSkipAndFinish}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100"
            >
              Skip & Finish
            </button>
            <button
              type="button"
              onClick={handleGeneratePublishing}
              disabled={genPub}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {genPub ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>{genPub ? 'Generating Kit...' : 'Generate Publishing Kit'}</span>
            </button>
            {genPub && (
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

        {project.publishing.skipped && !project.publishing.thumbnail && (
          <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
            <Check className="h-4 w-4" />
            Project finished! You can still generate Publishing Details anytime if needed.
          </p>
        )}

        {(project.publishing.titleOptions.length > 0 || project.publishing.thumbnail) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-slate-700">Title Options</span>
                  <button
                    type="button"
                    onClick={() => void copyText('title', project.publishing.selectedTitle)}
                    className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedField === 'title' ? 'Copied' : 'Copy selected'}
                  </button>
                </div>
                <div className="space-y-1.5">
                  {project.publishing.titleOptions.map((t) => (
                    <label
                      key={t}
                      className="flex items-start gap-2 rounded-lg border border-slate-200 p-2.5 text-xs cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="radio"
                        name="pub-title"
                        checked={project.publishing.selectedTitle === t}
                        onChange={() =>
                          void onSaveProject({
                            ...project,
                            publishing: { ...project.publishing, selectedTitle: t },
                          })
                        }
                        className="mt-0.5"
                      />
                      <span className="text-slate-900">{t}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-slate-700">YouTube Description</span>
                  <button
                    type="button"
                    onClick={() => void copyText('desc', project.publishing.description)}
                    className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedField === 'desc' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={project.publishing.description}
                  onChange={(e) =>
                    void onSaveProject({
                      ...project,
                      publishing: { ...project.publishing, description: e.target.value },
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                />
              </div>
            </div>

            {project.publishing.thumbnail && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">
                    Thumbnail ({project.setup.aspectRatio})
                  </span>
                  <a
                    href={project.publishing.thumbnail.url}
                    download={`${project.name.replace(/\s+/g, '_')}_thumbnail.png`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-800 hover:underline"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </a>
                </div>
                <div
                  className={`rounded-xl overflow-hidden border border-slate-200 bg-slate-100 ${
                    project.setup.aspectRatio === '9:16'
                      ? 'aspect-[9/16] max-w-[260px]'
                      : 'aspect-video'
                  }`}
                >
                  <img
                    src={project.publishing.thumbnail.url}
                    alt="Generated thumbnail"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
