import { ArrowRight, HelpCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { applyOutdatedFlags, computeImpactPreview, type ChangeKind } from '../../lib/dependencies.ts';
import type { AspectRatio, GeminiVoice, ImpactPreview, Project, SetupConfig } from '../../types.ts';
import { ImpactDialog } from '../ImpactDialog.tsx';
import { VoiceControl } from '../VoiceControl.tsx';

interface Step01SetupProps {
  project: Project;
  onSaveProject: (next: Project) => Promise<void>;
  onGoToStep: (step: 2) => Promise<void>;
}

const LENGTH_PRESETS = [
  { label: '30s', sec: 30 },
  { label: '1m', sec: 60 },
  { label: '2m', sec: 120 },
  { label: '3m', sec: 180 },
  { label: '5m', sec: 300 },
  { label: '10m', sec: 600 },
  { label: '15m', sec: 900 },
];

export function Step01Setup({ project, onSaveProject, onGoToStep }: Step01SetupProps) {
  const [name, setName] = useState(project.name);
  const [draft, setDraft] = useState<SetupConfig>(project.setup);
  const [saving, setSaving] = useState(false);
  const [pendingImpact, setPendingImpact] = useState<{
    kind: ChangeKind;
    impact: ImpactPreview;
    advanceAfter: boolean;
  } | null>(null);

  useEffect(() => {
    setName(project.name);
    setDraft(project.setup);
  }, [project.id, project.name, project.setup]);

  const sceneCount = Math.max(1, Math.ceil(draft.targetLengthSec / 5));
  const estFlowCredits = sceneCount * 10;
  const estVoiceUsd = Number((sceneCount * 0.005 + 0.04).toFixed(2));
  const topicWords = draft.topic.trim().split(/\s+/).filter(Boolean).length;
  const looksBroad = topicWords > 0 && topicWords <= 3 && !draft.topicAngle.trim();

  function detectPrimaryChange(): ChangeKind | null {
    if (draft.topic.trim() !== project.setup.topic.trim()) return 'topic';
    if (draft.targetLengthSec !== project.setup.targetLengthSec) return 'length';
    if (draft.aspectRatio !== project.setup.aspectRatio) return 'aspect_ratio';
    if (
      draft.voice !== project.setup.voice ||
      draft.deliveryStyle !== project.setup.deliveryStyle
    ) {
      return 'voice';
    }
    return null;
  }

  async function commitSave(advanceAfter: boolean, markOutdatedKind?: ChangeKind | null) {
    setSaving(true);
    try {
      let next: Project = {
        ...project,
        name: name.trim() || project.name,
        setup: draft,
        stepStatuses: {
          ...project.stepStatuses,
          1: draft.topic.trim() ? 'complete' : project.stepStatuses[1],
        },
      };
      if (markOutdatedKind) {
        next = applyOutdatedFlags(next, markOutdatedKind);
      }
      await onSaveProject(next);
      if (advanceAfter && draft.topic.trim()) {
        await onGoToStep(2);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(advanceAfter: boolean) {
    const changeKind = detectPrimaryChange();
    if (changeKind) {
      const impact = computeImpactPreview(project, changeKind);
      if (impact) {
        setPendingImpact({ kind: changeKind, impact, advanceAfter });
        return;
      }
    }
    await commitSave(advanceAfter, null);
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div>
          <label className="block text-sm font-medium text-slate-800 mb-1.5">Project Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. History of Deep Sea Cables"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-800 mb-1.5">Aspect Ratio</label>
          <div className="grid grid-cols-2 gap-2">
            {(['16:9', '9:16'] as AspectRatio[]).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => setDraft({ ...draft, aspectRatio: ratio })}
                className={`px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
                  draft.aspectRatio === ratio
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {ratio === '16:9' ? '16:9 Landscape' : '9:16 Vertical'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Target Length */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-sm font-medium text-slate-800">
            Target Length <span className="text-slate-400 font-normal">· 30 seconds to 15 minutes</span>
          </label>
          <span className="font-mono-tabular text-xs text-slate-600">
            {draft.targetLengthSec}s · {sceneCount} scenes (≤5s each)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {LENGTH_PRESETS.map((p) => (
            <button
              key={p.sec}
              type="button"
              onClick={() => setDraft({ ...draft, targetLengthSec: p.sec })}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium font-mono-tabular transition-colors ${
                draft.targetLengthSec === p.sec
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {p.label}
            </button>
          ))}
          <div className="flex items-center gap-1.5 ml-auto">
            <span className="text-xs text-slate-500">Custom (sec):</span>
            <input
              type="number"
              min={30}
              max={900}
              value={draft.targetLengthSec}
              onChange={(e) => {
                const v = Math.max(30, Math.min(900, Number(e.target.value) || 30));
                setDraft({ ...draft, targetLengthSec: v });
              }}
              className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Topic & Clarifying Angle */}
      <div className="space-y-3">
        <div>
          <label className="block text-sm font-medium text-slate-800 mb-1.5">
            Topic to Analyse
          </label>
          <textarea
            rows={2}
            value={draft.topic}
            onChange={(e) => setDraft({ ...draft, topic: e.target.value })}
            placeholder="What is this video about? e.g. How underwater fiber optic cables carry 99% of internet traffic"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>

        {looksBroad && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2">
            <HelpCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">This topic is broad — add an angle or audience below</p>
              <p className="text-amber-800 mt-0.5">
                Specifying who it is for (e.g. "explained visually for curious beginners" or "untold engineering failures") sharpens YouTube research and hooks.
              </p>
            </div>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-slate-800 mb-1.5">
            Target Angle / Audience <span className="text-slate-400 font-normal">· optional</span>
          </label>
          <input
            type="text"
            value={draft.topicAngle}
            onChange={(e) => setDraft({ ...draft, topicAngle: e.target.value })}
            placeholder="e.g. Visual engineering deep-dive for general curious viewers"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Narrator Voice + Sample Playback */}
      <div className="pt-2 border-t border-slate-200">
        <VoiceControl
          voice={draft.voice}
          deliveryStyle={draft.deliveryStyle}
          onChangeVoice={(voice: GeminiVoice) => setDraft({ ...draft, voice })}
          onChangeDelivery={(deliveryStyle) => setDraft({ ...draft, deliveryStyle })}
        />
      </div>

      {/* Cost Preview Strip */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
        <div>
          <p className="text-slate-500">Scene Count</p>
          <p className="text-base font-semibold font-mono-tabular text-slate-900 mt-0.5">
            {sceneCount} scenes
          </p>
          <p className="text-slate-500 mt-0.5">5s max per clip · new visual every cut</p>
        </div>
        <div>
          <p className="text-slate-500">Est. Flow Video Spend</p>
          <p className="text-base font-semibold font-mono-tabular text-slate-900 mt-0.5">
            ~{estFlowCredits} Flow credits
          </p>
          <p className="text-slate-500 mt-0.5">Stills 0 cr · {project.imageOptionCount} options/scene</p>
        </div>
        <div>
          <p className="text-slate-500">Est. Gemini Text & TTS</p>
          <p className="text-base font-semibold font-mono-tabular text-slate-900 mt-0.5">
            ~${estVoiceUsd.toFixed(2)}
          </p>
          <p className="text-slate-500 mt-0.5">FFmpeg stitch & local edits are free</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
        <button
          type="button"
          onClick={() => handleSave(false)}
          disabled={saving}
          className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-60"
        >
          Save Draft
        </button>
        <button
          type="button"
          onClick={() => handleSave(true)}
          disabled={saving || !draft.topic.trim()}
          className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
        >
          <span>Save & Continue to Visual Style</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <ImpactDialog
        open={Boolean(pendingImpact)}
        title="Setup Change Affects Downstream Steps"
        impact={pendingImpact?.impact ?? null}
        onCancel={() => setPendingImpact(null)}
        onApplyMarkOutdated={async () => {
          const info = pendingImpact;
          setPendingImpact(null);
          if (info) await commitSave(info.advanceAfter, info.kind);
        }}
      />
    </div>
  );
}
