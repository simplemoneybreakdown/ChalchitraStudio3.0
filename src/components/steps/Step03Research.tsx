import { AlertTriangle, ArrowRight, ExternalLink, FileText, Loader2, Plus, Search, Square, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import { applyOutdatedFlags, computeImpactPreview } from '../../lib/dependencies.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type {
  ImpactPreview,
  Project,
  ResearchBrief,
  TextAnalysisModel,
  YouTubeSource,
} from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';
import { TextModelSelect } from '../TextModelSelect.tsx';

interface Step03ResearchProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: 4) => Promise<void>;
}

export function Step03Research({ project, onSaveProject, onGoToStep }: Step03ResearchProps) {
  const [searchQuery, setSearchQuery] = useState(project.setup.topic);
  const [sourceCount, setSourceCount] = useState(10);
  const [customUrl, setCustomUrl] = useState('');
  const [searching, setSearching] = useState(false);
  const [addingUrl, setAddingUrl] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [lastAction, setLastAction] = useState<'search' | 'analyze'>('analyze');
  const [analysisModel, setAnalysisModel] = useState<TextAnalysisModel>('gemini-3.5-flash-lite');
  const [editingTranscriptId, setEditingTranscriptId] = useState<string | null>(null);
  const [briefDraft, setBriefDraft] = useState<ResearchBrief | null>(project.researchBrief);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingImpact, setPendingImpact] = useState<ImpactPreview | null>(null);

  useEffect(() => {
    setSearchQuery(project.setup.topic);
    setBriefDraft(project.researchBrief);
  }, [project.id, project.setup.topic, project.researchBrief]);

  const includedSources = project.researchSources.filter((s) => s.included);
  const usableTranscripts = includedSources.filter(
    (s) => Boolean(s.transcript && s.transcript.trim().length > 20),
  ).length;

  async function handleSearch() {
    setLastAction('search');
    setSearching(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.searchResearch(project.id, {
        topic: searchQuery,
        totalCount: sourceCount,
        model: analysisModel,
      });
      await onSaveProject(res.project);
      setNotice(
        `Loaded ${res.project.researchSources.length} videos (${res.method === 'youtube_api' ? 'YouTube Data API' : 'grounded web search'}).`,
      );
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Research search failed.');
      }
    } finally {
      setSearching(false);
    }
  }

  async function handleAddUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!customUrl.trim()) return;
    setError(null);
    setNotice(null);
    setAddingUrl(true);
    try {
      const res = await api.addResearchUrl(project.id, customUrl);
      await onSaveProject(res.project);
      setCustomUrl('');
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not add YouTube link.');
      }
    } finally {
      setAddingUrl(false);
    }
  }

  async function updateSources(nextSources: YouTubeSource[]) {
    await onSaveProject({ ...project, researchSources: nextSources });
  }

  async function handleAnalyze() {
    setLastAction('analyze');
    setAnalyzing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.analyzeResearch(project.id, analysisModel);
      await onSaveProject(res.project);
      setBriefDraft(res.project.researchBrief);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Analysis failed.');
      }
    } finally {
      setAnalyzing(false);
    }
  }

  async function saveBriefAndContinue(advance: boolean, markOutdated: boolean) {
    if (!briefDraft) return;
    let next: Project = {
      ...project,
      researchBrief: { ...briefDraft, approved: true },
      stepStatuses: { ...project.stepStatuses, 3: 'complete' },
    };
    if (markOutdated) {
      next = applyOutdatedFlags(next, 'research_brief');
    }
    await onSaveProject(next);
    if (advance) await onGoToStep(4);
  }

  async function handleApproveBrief(advance: boolean) {
    if (!briefDraft) return;
    const changed = JSON.stringify(briefDraft) !== JSON.stringify(project.researchBrief);
    if (changed) {
      const impact = computeImpactPreview(project, 'research_brief');
      if (impact) {
        setPendingImpact(impact);
        return;
      }
    }
    await saveBriefAndContinue(advance, false);
  }

  return (
    <div className="space-y-6">
      {/* Search Controls */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            Prioritizes all-time most viral & most-watched videos first, plus recent viral uploads (no language or date filters).
          </span>
          <span className="font-mono-tabular">Low cost · ~$0.02 est.</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search topic..."
            className="flex-1 min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          />
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500">Shortlist:</span>
            <input
              type="number"
              min={2}
              max={20}
              value={sourceCount}
              onChange={(e) => setSourceCount(Math.max(2, Math.min(20, Number(e.target.value) || 10)))}
              className="w-16 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-mono-tabular"
            />
          </div>
          <TextModelSelect
            value={analysisModel}
            onChange={setAnalysisModel}
            disabled={searching || analyzing}
            ariaLabel="Research search model"
          />
          <button
            type="button"
            onClick={handleSearch}
            disabled={searching || !searchQuery.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-4 py-2 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            <span>{searching ? 'Searching...' : 'Find Viral Videos'}</span>
          </button>
          {searching && (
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

        <form onSubmit={handleAddUrl} className="flex flex-wrap sm:flex-nowrap gap-2 pt-1">
          <input
            type="text"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="Add specific YouTube link (https://youtube.com/watch?v=...)"
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
          />
          <button
            type="submit"
            disabled={addingUrl}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {addingUrl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{addingUrl ? 'Adding...' : 'Add Link'}</span>
          </button>
          {addingUrl && (
            <button
              type="button"
              onClick={() => abortAllActiveRequests()}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <Square className="h-3 w-3 fill-amber-950" />
              <span>Stop</span>
            </button>
          )}
        </form>
      </div>

      {notice && (
        <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          {notice}
        </p>
      )}
      <LiveFailoverBanner
        active={searching || analyzing || addingUrl}
        label={
          searching
            ? 'Searching viral YouTube videos...'
            : addingUrl
              ? 'Fetching YouTube transcript...'
              : 'Analyzing video transcripts...'
        }
        hasError={Boolean(error)}
        onRetry={() => (lastAction === 'search' ? void handleSearch() : void handleAnalyze())}
      />
      {error && (
        <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {/* Low transcript availability warning */}
      {project.researchSources.length > 0 && usableTranscripts < 2 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">
              Only {usableTranscripts} of {includedSources.length} included videos returned automatic transcripts.
            </p>
            <p className="text-amber-800 mt-0.5">
              You can paste a transcript manually on any row below, add specific video links, try a broader search term, or still run analysis with fewer sources.
            </p>
          </div>
        </div>
      )}

      {/* Shortlist Table */}
      {project.researchSources.length > 0 && (
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Source Shortlist · {includedSources.length} selected · {usableTranscripts} with transcripts
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <TextModelSelect
                value={analysisModel}
                onChange={setAnalysisModel}
                disabled={analyzing || searching}
                ariaLabel="Transcript analysis model"
                className="py-1.5"
              />
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={analyzing || includedSources.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-3.5 py-1.5 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
              >
                {analyzing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {analyzing
                    ? 'Analyzing...'
                    : `Analyze Transcripts (~$${analysisModel === 'gemini-3.5-flash-lite' ? '0.005' : '0.02'})`}
                </span>
              </button>
              {analyzing && (
                <button
                  type="button"
                  onClick={() => abortAllActiveRequests()}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100"
                >
                  <Square className="h-3 w-3 fill-amber-950" />
                  <span>Stop</span>
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {project.researchSources.map((src) => (
              <div key={src.id} className="p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={src.included}
                      onChange={(e) =>
                        updateSources(
                          project.researchSources.map((s) =>
                            s.id === src.id ? { ...s, included: e.target.checked } : s,
                          ),
                        )
                      }
                      className="mt-1 rounded border-slate-300"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-900 truncate">{src.title}</span>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-slate-800 shrink-0"
                          title="Open on YouTube"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {src.channel} ·{' '}
                        {src.bucket === 'all_time'
                          ? 'All-Time Viral'
                          : src.bucket === 'recent'
                            ? 'Recent Viral'
                            : 'Manual Link'}{' '}
                        {src.viewCount ? `· ${src.viewCount.toLocaleString()} views` : ''} ·{' '}
                        <span
                          className={
                            src.transcriptStatus === 'ready' || src.transcriptStatus === 'manual'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }
                        >
                          {src.transcriptStatus === 'ready'
                            ? 'Transcript ready'
                            : src.transcriptStatus === 'manual'
                              ? 'Manual transcript'
                              : 'No captions'}
                        </span>
                      </p>
                    </div>
                  </label>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingTranscriptId(editingTranscriptId === src.id ? null : src.id)
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{src.transcript ? 'View / Edit Transcript' : 'Paste Transcript'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSources(project.researchSources.filter((s) => s.id !== src.id))
                      }
                      className="p-1.5 rounded-md text-slate-400 hover:text-red-700 hover:bg-red-50"
                      title="Remove source"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {editingTranscriptId === src.id && (
                  <div className="pl-7">
                    <textarea
                      rows={4}
                      value={src.transcript || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        void updateSources(
                          project.researchSources.map((s) =>
                            s.id === src.id
                              ? {
                                  ...s,
                                  transcript: val,
                                  transcriptStatus: val.trim() ? 'manual' : 'missing',
                                }
                              : s,
                          ),
                        );
                      }}
                      placeholder="Paste transcript text here for analysis (never copied verbatim into your script)..."
                      className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Editable Research Brief */}
      {briefDraft && (
        <div className="border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Research Brief (Editable)</h2>
            <span className="text-xs text-slate-500">Original synthesis only — never copies source phrasing</span>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Summary</label>
            <textarea
              rows={3}
              value={briefDraft.summary}
              onChange={(e) => setBriefDraft({ ...briefDraft, summary: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Recommended Original Angle</label>
              <textarea
                rows={2}
                value={briefDraft.recommendedAngle}
                onChange={(e) => setBriefDraft({ ...briefDraft, recommendedAngle: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Structure & Pacing</label>
              <textarea
                rows={2}
                value={briefDraft.structureAndPacing}
                onChange={(e) => setBriefDraft({ ...briefDraft, structureAndPacing: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Observed Hook Patterns (one per line)</label>
              <textarea
                rows={3}
                value={briefDraft.hookPatterns.join('\n')}
                onChange={(e) =>
                  setBriefDraft({ ...briefDraft, hookPatterns: e.target.value.split('\n').filter(Boolean) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Gaps & Uncovered Angles (one per line)</label>
              <textarea
                rows={3}
                value={briefDraft.contentGapsAndAngles.join('\n')}
                onChange={(e) =>
                  setBriefDraft({
                    ...briefDraft,
                    contentGapsAndAngles: e.target.value.split('\n').filter(Boolean),
                  })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => handleApproveBrief(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:bg-slate-100"
            >
              Save Brief
            </button>
            <button
              type="button"
              onClick={() => handleApproveBrief(true)}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
            >
              <span>Approve Brief & Continue to Script</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <ImpactDialog
        open={Boolean(pendingImpact)}
        title="Research Brief Edit"
        impact={pendingImpact}
        onCancel={() => setPendingImpact(null)}
        onApplyMarkOutdated={async () => {
          setPendingImpact(null);
          await saveBriefAndContinue(false, true);
        }}
      />
    </div>
  );
}
