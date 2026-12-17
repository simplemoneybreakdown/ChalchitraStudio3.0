import { ArrowRight, Check, History, Loader2, Plus, RefreshCw, Square, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { applyOutdatedFlags, computeImpactPreview } from '../../lib/dependencies.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../../lib/requestManager.ts';
import type { CharacterEntry, ImpactPreview, Project } from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { LiveFailoverBanner } from '../LiveFailoverBanner.tsx';

interface Step05CharactersProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: 6) => Promise<void>;
}

export function Step05Characters({ project, onSaveProject, onGoToStep }: Step05CharactersProps) {
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [variantCount, setVariantCount] = useState(2);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingImpact, setPendingImpact] = useState<{
    charId: string;
    patch: Partial<CharacterEntry>;
    impact: ImpactPreview;
  } | null>(null);

  async function commitCharPatch(charId: string, patch: Partial<CharacterEntry>, markOutdated: boolean) {
    let next: Project = {
      ...project,
      charactersSkipped: false,
      characters: project.characters.map((c) => (c.id === charId ? { ...c, ...patch } : c)),
    };
    if (markOutdated) {
      next = applyOutdatedFlags(next, 'character', { characterId: charId });
    }
    await onSaveProject(next);
  }

  function handleCharEdit(char: CharacterEntry, patch: Partial<CharacterEntry>) {
    const impact = computeImpactPreview(project, 'character', { characterId: char.id });
    if (impact) {
      setPendingImpact({ charId: char.id, patch, impact });
      return;
    }
    void commitCharPatch(char.id, patch, false);
  }

  async function handleGenerateRefs(charId: string) {
    setGeneratingId(charId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.generateCharacterRef(project.id, charId, variantCount);
      await onSaveProject({ ...res.project, charactersSkipped: false });
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Character reference generation failed.');
      }
    } finally {
      setGeneratingId(null);
    }
  }

  async function handleAddCharacter() {
    const created: CharacterEntry = {
      id: `char-${Date.now().toString(36)}`,
      name: `New Character ${project.characters.length + 1}`,
      role: 'character',
      description: `Appearance and wardrobe in ${project.styleGuide.name} style.`,
      options: [],
      history: [],
      approved: false,
    };
    await onSaveProject({
      ...project,
      charactersSkipped: false,
      characters: [...project.characters, created],
    });
  }

  async function handleContinueWithoutCharacters() {
    await onSaveProject({
      ...project,
      charactersSkipped: true,
      stepStatuses: { ...project.stepStatuses, 5: 'complete' },
    });
    await onGoToStep(6);
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-600">
          <p className="text-sm font-semibold text-slate-900">Shared Character, Prop & Setting Sheet</p>
          <p className="mt-0.5">
            Approved reference images attach automatically to matching scene prompts. Stills cost 0 Flow credits.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500">Options:</span>
            <select
              value={variantCount}
              onChange={(e) => setVariantCount(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          {project.characters.length > 0 && (
            <button
              type="button"
              onClick={() =>
                void onSaveProject({ ...project, characters: [], charactersSkipped: true })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear All
            </button>
          )}
          <button
            type="button"
            onClick={handleAddCharacter}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Entry
          </button>
        </div>
      </div>

      {project.charactersSkipped && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
          <span>
            Fixed characters are skipped for this project. Scene images and thumbnails will follow your storyboard and visual style directly.
          </span>
          {project.characters.length > 0 && (
            <button
              type="button"
              onClick={() => void onSaveProject({ ...project, charactersSkipped: false })}
              className="px-3 py-1 rounded-md border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-100 shrink-0"
            >
              Re-enable Characters
            </button>
          )}
        </div>
      )}

      <LiveFailoverBanner
        active={Boolean(generatingId)}
        label="Generating character reference options..."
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

      {project.characters.length === 0 ? (
        <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-2">
          <p className="text-sm font-medium text-slate-800">No recurring characters extracted from script</p>
          <p className="text-xs text-slate-500">
            Add a character, prop, or recurring setting above, or continue straight to Scene Images.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {project.characters.map((ch) => (
            <div key={ch.id} className="border border-slate-200 rounded-xl p-5 space-y-4 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 flex-1">
                  <input
                    type="text"
                    defaultValue={ch.name}
                    onBlur={(e) => {
                      if (e.target.value !== ch.name) handleCharEdit(ch, { name: e.target.value });
                    }}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-900"
                  />
                  <select
                    value={ch.role}
                    onChange={(e) =>
                      void commitCharPatch(ch.id, { role: e.target.value as CharacterEntry['role'] }, false)
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                  >
                    <option value="character">Character</option>
                    <option value="prop">Prop</option>
                    <option value="setting">Setting</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleGenerateRefs(ch.id)}
                    disabled={generatingId === ch.id}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-3.5 py-1.5 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    {generatingId === ch.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {generatingId === ch.id
                        ? 'Generating...'
                        : ch.options.length > 0
                          ? 'Regenerate Refs'
                          : 'Generate Reference'}
                    </span>
                  </button>
                  {generatingId === ch.id && (
                    <button
                      type="button"
                      onClick={() => abortAllActiveRequests()}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100"
                    >
                      <Square className="h-3 w-3 fill-amber-950" />
                      <span>Stop</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveProject({
                        ...project,
                        characters: project.characters.filter((c) => c.id !== ch.id),
                      })
                    }
                    className="p-1.5 rounded-md border border-slate-200 text-slate-400 hover:text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">Canonical Visual Description</label>
                <textarea
                  rows={2}
                  defaultValue={ch.description}
                  onBlur={(e) => {
                    if (e.target.value !== ch.description) {
                      handleCharEdit(ch, { description: e.target.value });
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800"
                />
              </div>

              {ch.options.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {ch.options.map((opt) => {
                    const selected = ch.selectedImageId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          handleCharEdit(ch, { selectedImageId: opt.id, approved: true })
                        }
                        className={`rounded-lg border overflow-hidden text-left transition-colors ${
                          selected
                            ? 'border-slate-900 ring-2 ring-slate-900/15'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <div className="aspect-video bg-slate-100">
                          <img
                            src={opt.url}
                            alt={ch.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="px-2.5 py-1.5 flex items-center justify-between text-xs">
                          <span className="text-slate-600 truncate">{opt.model || 'Flow'}</span>
                          {selected && <Check className="h-3.5 w-3.5 text-emerald-700 shrink-0" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {ch.history.length > 0 && (
                <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
                  <History className="h-3.5 w-3.5" />
                  <span>{ch.history.length} previous version(s) kept ·</span>
                  <button
                    type="button"
                    onClick={() => {
                      const prev = ch.history[0];
                      handleCharEdit(ch, {
                        options: [prev, ...ch.options.filter((o) => o.id !== prev.id)],
                        selectedImageId: prev.id,
                      });
                    }}
                    className="text-slate-800 font-medium hover:underline"
                  >
                    Revert to previous
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
        {project.characters.length > 0 ? (
          <>
            <button
              type="button"
              onClick={handleContinueWithoutCharacters}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100"
            >
              <span>Skip Fixed Characters & Continue</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={async () => {
                await onSaveProject({
                  ...project,
                  charactersSkipped: false,
                  stepStatuses: { ...project.stepStatuses, 5: 'complete' },
                });
                await onGoToStep(6);
              }}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
            >
              <span>Approve Character Sheet & Continue to Scene Images</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={handleContinueWithoutCharacters}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
          >
            <span>Continue Without Characters to Scene Images</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>

      <ImpactDialog
        open={Boolean(pendingImpact)}
        title="Character Update Affects Matching Scenes"
        impact={pendingImpact?.impact ?? null}
        onCancel={() => setPendingImpact(null)}
        onApplyMarkOutdated={async () => {
          if (!pendingImpact) return;
          const { charId, patch } = pendingImpact;
          setPendingImpact(null);
          await commitCharPatch(charId, patch, true);
        }}
      />
    </div>
  );
}
