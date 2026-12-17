import type { ImpactPreview, Project, StepId } from '../types.ts';

export type ChangeKind =
  | 'topic'
  | 'length'
  | 'aspect_ratio'
  | 'voice'
  | 'visual_style'
  | 'research_brief'
  | 'scene_text'
  | 'character'
  | 'selected_image'
  | 'video_prompt';

const STEP_LABELS: Record<StepId, string> = {
  1: '01 Setup',
  2: '02 Visual Style',
  3: '03 Research',
  4: '04 Script & Storyboard',
  5: '05 Character Sheet',
  6: '06 Scene Images',
  7: '07 Video Prompts',
  8: '08 Pilot Test',
  9: '09 Full Video',
  10: '10 Voice, Stitch & Export',
};

export function stepLabel(step: StepId): string {
  return STEP_LABELS[step];
}

export function computeImpactPreview(
  project: Project,
  kind: ChangeKind,
  opts?: { sceneId?: string; characterId?: string },
): ImpactPreview | null {
  const hasResearch = project.researchSources.length > 0 || Boolean(project.researchBrief);
  const hasScript = project.scenes.length > 0;
  const hasChars = project.characters.some((c) => c.options.length > 0);
  const hasImages = project.scenes.some((s) => s.imageOptions.length > 0);
  const hasVideos = project.scenes.some((s) => Boolean(s.videoClip)) || Boolean(project.pilot.videoClip);
  const hasAudio = project.scenes.some((s) => Boolean(s.audioClip)) || Boolean(project.finalVideoUrl);

  let affectedSteps: StepId[] = [];
  let affectedSceneIds: string[] = [];

  if (kind === 'topic') {
    if (!hasResearch && !hasScript) return null;
    affectedSteps = [3, 4, 5, 6, 7, 8, 9, 10];
  } else if (kind === 'length') {
    if (!hasScript) return null;
    affectedSteps = [4, 5, 6, 7, 8, 9, 10];
  } else if (kind === 'aspect_ratio') {
    if (!hasImages && !hasVideos) return null;
    affectedSteps = [6, 7, 8, 9, 10];
  } else if (kind === 'voice') {
    if (!hasAudio) return null;
    affectedSteps = [8, 10];
  } else if (kind === 'visual_style') {
    if (!hasChars && !hasImages && !hasVideos) return null;
    affectedSteps = [5, 6, 7, 8, 9, 10];
  } else if (kind === 'research_brief') {
    if (!hasScript) return null;
    affectedSteps = [4];
  } else if (kind === 'scene_text' && opts?.sceneId) {
    const sc = project.scenes.find((s) => s.id === opts.sceneId);
    if (!sc || (sc.imageOptions.length === 0 && !sc.videoClip && !sc.audioClip)) return null;
    affectedSteps = [6, 7, 9, 10];
    affectedSceneIds = [sc.id];
  } else if (kind === 'character' && opts?.characterId) {
    const matchingScenes = project.scenes.filter(
      (s) => s.characterIds.includes(opts.characterId!) && (s.imageOptions.length > 0 || Boolean(s.videoClip)),
    );
    if (matchingScenes.length === 0) return null;
    affectedSteps = [6, 7, 9, 10];
    affectedSceneIds = matchingScenes.map((s) => s.id);
  } else if (kind === 'selected_image' && opts?.sceneId) {
    const sc = project.scenes.find((s) => s.id === opts.sceneId);
    if (!sc || !sc.videoClip) return null;
    affectedSteps = [7, 9, 10];
    affectedSceneIds = [sc.id];
  } else if (kind === 'video_prompt' && opts?.sceneId) {
    const sc = project.scenes.find((s) => s.id === opts.sceneId);
    if (!sc || !sc.videoClip) return null;
    affectedSteps = [9, 10];
    affectedSceneIds = [sc.id];
  }

  if (affectedSteps.length === 0) return null;

  const relevantSpend = project.spendLedger.filter((entry) => affectedSteps.includes(entry.step));
  const alreadySpentCredits = relevantSpend.reduce((sum, e) => sum + e.credits, 0);
  const alreadySpentUsd = Number(relevantSpend.reduce((sum, e) => sum + e.costUsd, 0).toFixed(3));

  const targetCount = affectedSceneIds.length > 0 ? affectedSceneIds.length : project.scenes.length || 1;
  const estCredits = affectedSteps.includes(9) ? targetCount * 10 : 0;
  const estUsd = Number((affectedSteps.includes(10) ? targetCount * 0.005 : 0.02).toFixed(3));

  const generatedParts: string[] = [];
  if (affectedSceneIds.length > 0) {
    generatedParts.push(`${affectedSceneIds.length} scene(s) directly affected`);
  } else {
    if (hasResearch && affectedSteps.includes(3)) generatedParts.push(`${project.researchSources.length} YouTube sources`);
    if (hasScript && affectedSteps.includes(4)) generatedParts.push(`${project.scenes.length} script scenes`);
    if (hasImages && affectedSteps.includes(6)) generatedParts.push('generated scene images');
    if (hasVideos && affectedSteps.includes(9)) generatedParts.push('rendered 5s video clips');
    if (hasAudio && affectedSteps.includes(10)) generatedParts.push('narration & stitched MP4');
  }

  return {
    affectedSteps,
    affectedSceneIds,
    alreadyGeneratedSummary: generatedParts.join(', ') || 'Downstream step outputs exist',
    alreadySpentCredits,
    alreadySpentUsd,
    regenerateEstimate: {
      tier: estCredits > 100 ? 'High' : estCredits > 0 ? 'Medium' : 'Low',
      credits: estCredits,
      estimatedUsd: estUsd,
      breakdown: `${targetCount} affected unit(s) across ${affectedSteps.length} step(s)`,
    },
  };
}

export function applyOutdatedFlags(
  project: Project,
  kind: ChangeKind,
  opts?: { sceneId?: string; characterId?: string },
): Project {
  const next: Project = structuredClone(project);
  const impact = computeImpactPreview(project, kind, opts);
  if (!impact) return next;

  for (const step of impact.affectedSteps) {
    if (next.stepStatuses[step] === 'complete') {
      next.stepStatuses[step] = 'outdated';
    }
  }

  if (impact.affectedSceneIds.length > 0) {
    const idSet = new Set(impact.affectedSceneIds);
    next.scenes = next.scenes.map((sc) => {
      if (!idSet.has(sc.id)) return sc;
      return {
        ...sc,
        outdatedFlags: {
          image: sc.imageOptions.length > 0 && impact.affectedSteps.includes(6) ? true : sc.outdatedFlags.image,
          videoPrompt: impact.affectedSteps.includes(7) ? true : sc.outdatedFlags.videoPrompt,
          video: Boolean(sc.videoClip) && impact.affectedSteps.includes(9) ? true : sc.outdatedFlags.video,
          audio: Boolean(sc.audioClip) && impact.affectedSteps.includes(10) ? true : sc.outdatedFlags.audio,
        },
      };
    });
  } else {
    next.scenes = next.scenes.map((sc) => ({
      ...sc,
      outdatedFlags: {
        image: sc.imageOptions.length > 0 && impact.affectedSteps.includes(6) ? true : sc.outdatedFlags.image,
        videoPrompt: impact.affectedSteps.includes(7) ? true : sc.outdatedFlags.videoPrompt,
        video: Boolean(sc.videoClip) && impact.affectedSteps.includes(9) ? true : sc.outdatedFlags.video,
        audio: Boolean(sc.audioClip) && impact.affectedSteps.includes(10) ? true : sc.outdatedFlags.audio,
      },
    }));
  }

  if (
    (kind === 'topic' || kind === 'visual_style' || kind === 'research_brief' || kind === 'scene_text') &&
    (next.publishing.selectedTitle || next.publishing.thumbnail)
  ) {
    next.publishing.outdated = true;
  }

  return next;
}
