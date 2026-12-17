import {
  AlertCircle,
  Check,
  FolderPlus,
  Loader2,
  Lock,
  Square,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { SettingsPanel } from './components/SettingsPanel.tsx';
import { SpendDrawer } from './components/SpendDrawer.tsx';
import { Step01Setup } from './components/steps/Step01Setup.tsx';
import { Step02Style } from './components/steps/Step02Style.tsx';
import { Step03Research } from './components/steps/Step03Research.tsx';
import { Step04Script } from './components/steps/Step04Script.tsx';
import { Step05Characters } from './components/steps/Step05Characters.tsx';
import { Step06Images } from './components/steps/Step06Images.tsx';
import { Step07VideoPrompts } from './components/steps/Step07VideoPrompts.tsx';
import { Step08Pilot } from './components/steps/Step08Pilot.tsx';
import { Step09FullVideo } from './components/steps/Step09FullVideo.tsx';
import { Step10StitchPublish } from './components/steps/Step10StitchPublish.tsx';
import { api } from './lib/api.ts';
import { abortAllActiveRequests, useActiveRequests } from './lib/requestManager.ts';
import type {
  AppSettings,
  Project,
  ProjectSummary,
  StepId,
  StepStatus,
} from './types.ts';

const STEP_DEFINITIONS: ReadonlyArray<{ id: StepId; title: string; subtitle: string }> = [
  { id: 1, title: 'Setup', subtitle: 'Format, length & voice' },
  { id: 2, title: 'Visual Style', subtitle: 'Palette & look guide' },
  { id: 3, title: 'Research', subtitle: 'Viral YouTube insights' },
  { id: 4, title: 'Script & Storyboard', subtitle: '5s scenes & chapters' },
  { id: 5, title: 'Character Sheet', subtitle: 'Consistent references' },
  { id: 6, title: 'Scene Images', subtitle: 'Side-by-side picker' },
  { id: 7, title: 'Video Prompts', subtitle: '5s motion direction' },
  { id: 8, title: 'Pilot Test', subtitle: '1-scene approval gate' },
  { id: 9, title: 'Full Video', subtitle: 'Batch 5s Flow clips' },
  { id: 10, title: 'Voice, Stitch & Export', subtitle: 'MP4 & publishing kit' },
];

export default function App() {
  const [tab, setTab] = useState<'pipeline' | 'settings'>('pipeline');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [spendOpen, setSpendOpen] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const activeRequests = useActiveRequests();

  const loadWorkspace = useCallback(async (preferredId?: string) => {
    try {
      const [projListRes, settingsRes] = await Promise.all([
        api.listProjects(),
        api.getSettings(),
      ]);
      setProjects(projListRes.projects);
      setSettings(settingsRes.settings);

      const targetId =
        preferredId && projListRes.projects.some((p) => p.id === preferredId)
          ? preferredId
          : projListRes.projects[0]?.id;

      if (targetId) {
        const { project } = await api.getProject(targetId);
        setActiveProject(project);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load studio workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Poll active project while a background job is running
  useEffect(() => {
    if (!activeProject?.id || !activeProject.job.running) return;
    const timer = setInterval(async () => {
      try {
        const { project } = await api.getProject(activeProject.id);
        setActiveProject(project);
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [activeProject?.id, activeProject?.job.running]);

  async function handleSelectProject(id: string) {
    setError(null);
    try {
      const { project } = await api.getProject(id);
      setActiveProject(project);
      setTab('pipeline');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch project.');
    }
  }

  async function handleCreateProject() {
    setCreatingProject(true);
    try {
      const { project } = await api.createProject(`Video Project ${projects.length + 1}`);
      await loadWorkspace(project.id);
      setTab('pipeline');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create project.');
    } finally {
      setCreatingProject(false);
    }
  }

  async function handleDeleteCurrentProject() {
    if (!activeProject || projects.length <= 1) return;
    try {
      await api.deleteProject(activeProject.id);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete project.');
    }
  }

  async function handleSelectStep(stepId: StepId) {
    if (!activeProject) return;
    const prevComplete = stepId === 1 || activeProject.stepStatuses[(stepId - 1) as StepId] === 'complete';
    const currentStatus = activeProject.stepStatuses[stepId];
    const unlocked = currentStatus !== 'not_started' || prevComplete;
    if (!unlocked) return;

    try {
      const { project } = await api.updateProject(activeProject.id, { activeStep: stepId });
      setActiveProject(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change step.');
    }
  }

  async function handleStopJob() {
    if (!activeProject) return;
    await api.stopJob(activeProject.id);
  }

  const totalCredits = activeProject?.spendLedger.reduce((a, b) => a + b.credits, 0) ?? 0;
  const totalUsd = activeProject?.spendLedger.reduce((a, b) => a + b.costUsd, 0) ?? 0;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-slate-900" />
          <span>Loading Chalchitra Studio...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
        <div className="flex items-center gap-6 min-w-0">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Chalchitra Studio
          </span>

          <nav className="flex items-center gap-5 text-sm font-medium">
            <button
              type="button"
              onClick={() => setTab('pipeline')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                tab === 'pipeline'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Pipeline
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('settings');
                void api
                  .getSettings()
                  .then((res) => setSettings(res.settings))
                  .catch(() => undefined);
              }}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                tab === 'settings'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Settings (Failover Chain)
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {activeProject && (
            <>
              <div className="hidden md:flex items-center gap-2">
                <select
                  aria-label="Switch project"
                  value={activeProject.id}
                  onChange={(e) => handleSelectProject(e.target.value)}
                  className="max-w-[210px] truncate rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 focus:border-slate-900 focus:outline-none"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {projects.length > 1 && (
                  <button
                    type="button"
                    onClick={handleDeleteCurrentProject}
                    title="Delete current project"
                    className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSpendOpen(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs text-slate-700 font-mono-tabular whitespace-nowrap shrink-0"
              >
                Spend: {totalCredits} cr · ${totalUsd.toFixed(2)}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleCreateProject}
            disabled={creatingProject}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>New Project</span>
          </button>
        </div>
      </header>

      {/* Live Background Job or Foreground Request Banner */}
      {(activeProject?.job.running || activeRequests.length > 0) && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 flex items-center justify-between gap-4 text-sm text-amber-950">
          <div className="flex items-center gap-3 min-w-0">
            <Loader2 className="h-4 w-4 animate-spin text-amber-700 shrink-0" />
            <span className="font-medium truncate">
              {activeProject?.job.running
                ? activeProject.job.currentLabel || 'Working...'
                : activeRequests[activeRequests.length - 1]?.label || 'Processing backend request...'}
            </span>
            {activeProject?.job.running && (
              <span className="font-mono-tabular text-xs text-amber-800 shrink-0">
                {activeProject.job.completedUnits} of {activeProject.job.totalUnits}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              abortAllActiveRequests();
              if (activeProject?.job.running) {
                void handleStopJob();
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-amber-300 bg-white text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
          >
            <Square className="h-3 w-3 fill-amber-950" />
            Stop
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 flex items-center gap-2 text-sm text-red-900">
          <AlertCircle className="h-4 w-4 text-red-700 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Content */}
      {tab === 'settings' && settings ? (
        <main className="flex-1 overflow-y-auto p-6 sm:p-8">
          <SettingsPanel settings={settings} onSettingsUpdated={setSettings} />
        </main>
      ) : activeProject ? (
        <div className="flex-1 flex min-h-0">
          {/* Left Stepper Rail */}
          <aside className="w-[212px] md:w-[256px] bg-white border-r border-slate-200 p-3 md:p-4 overflow-y-auto shrink-0">
            <div className="px-2 pb-3 mb-2 border-b border-slate-100">
              <p className="text-xs font-medium text-slate-500">Production Pipeline</p>
              <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">{activeProject.name}</p>
            </div>
            <ol className="space-y-1">
              {STEP_DEFINITIONS.map((step) => {
                const status: StepStatus = activeProject.stepStatuses[step.id];
                const isActive = activeProject.activeStep === step.id;
                const prevComplete =
                  step.id === 1 || activeProject.stepStatuses[(step.id - 1) as StepId] === 'complete';
                const unlocked = status !== 'not_started' || prevComplete;

                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      disabled={!unlocked}
                      onClick={() => handleSelectStep(step.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-start gap-2.5 ${
                        isActive
                          ? 'bg-slate-900 text-white'
                          : unlocked
                            ? 'hover:bg-slate-100 text-slate-800'
                            : 'text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <span
                        className={`font-mono-tabular text-xs font-semibold mt-0.5 shrink-0 ${
                          isActive ? 'text-amber-300' : 'text-slate-400'
                        }`}
                      >
                        {String(step.id).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium truncate">{step.title}</span>
                          {status === 'complete' && (
                            <Check
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isActive ? 'text-emerald-300' : 'text-emerald-600'
                              }`}
                            />
                          )}
                          {status === 'outdated' && (
                            <span
                              className={`text-[11px] font-medium shrink-0 ${
                                isActive ? 'text-amber-300' : 'text-amber-700'
                              }`}
                            >
                              Outdated
                            </span>
                          )}
                          {!unlocked && <Lock className="h-3 w-3 shrink-0 text-slate-300" />}
                        </div>
                        <p
                          className={`hidden md:block text-xs truncate ${
                            isActive ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {step.subtitle}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          </aside>

          {/* Active Step Viewport */}
          <main className="flex-1 overflow-y-auto p-6 sm:p-8">
            <div className="max-w-5xl mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <p className="text-xs font-mono-tabular text-slate-500">
                    Step {String(activeProject.activeStep).padStart(2, '0')} of 10
                  </p>
                  <h1 className="text-2xl font-semibold text-slate-900 mt-0.5">
                    {STEP_DEFINITIONS.find((s) => s.id === activeProject.activeStep)?.title}
                  </h1>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-500 font-mono-tabular">
                    {activeProject.setup.aspectRatio} · {activeProject.setup.targetLengthSec}s ·{' '}
                    {Math.ceil(activeProject.setup.targetLengthSec / 5)} scenes
                  </span>
                </div>
              </div>

              {activeProject.activeStep === 1 && (
                <Step01Setup
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 2 && (
                <Step02Style
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 3 && (
                <Step03Research
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 4 && (
                <Step04Script
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 5 && (
                <Step05Characters
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 6 && (
                <Step06Images
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onRefreshProject={async () => {
                    const { project } = await api.getProject(activeProject.id);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 7 && (
                <Step07VideoPrompts
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 8 && (
                <Step08Pilot
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 9 && (
                <Step09FullVideo
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onRefreshProject={async () => {
                    const { project } = await api.getProject(activeProject.id);
                    setActiveProject(project);
                  }}
                  onGoToStep={async (step) => {
                    const { project } = await api.updateProject(activeProject.id, { activeStep: step });
                    setActiveProject(project);
                  }}
                />
              )}

              {activeProject.activeStep === 10 && (
                <Step10StitchPublish
                  project={activeProject}
                  onSaveProject={async (next) => {
                    const { project } = await api.updateProject(activeProject.id, next);
                    setActiveProject(project);
                  }}
                  onRefreshProject={async () => {
                    const { project } = await api.getProject(activeProject.id);
                    setActiveProject(project);
                  }}
                />
              )}
            </div>
          </main>
        </div>
      ) : null}

      {activeProject && (
        <SpendDrawer project={activeProject} open={spendOpen} onClose={() => setSpendOpen(false)} />
      )}
    </div>
  );
}
