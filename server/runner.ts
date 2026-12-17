import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AssetVersion, Project, Scene, SpendEntry, StepId } from '../src/types.ts';
import { isAbortError, runWithAbortSignal, throwIfAborted } from './abortContext.ts';
import { AllAccountsExhaustedError } from './failover.ts';
import { generateImageOptionsUnified, generateVideo5sUnified } from './flowBridge.ts';
import { synthesizeVoiceWav } from './gemini.ts';
import { probeMediaDurationSec, stitchSyncedClipsToMp4, syncSceneClipToAudio } from './media.ts';
import { loadProject, projectMediaDir, resolveInside, saveProject, writeProjectMedia } from './storage.ts';

const activeRunLoops = new Set<string>();
const stopSignals = new Set<string>();
const runControllers = new Map<string, AbortController>();

export function requestProjectStop(projectId: string): void {
  stopSignals.add(projectId);
  runControllers.get(projectId)?.abort();
}

export function isStopRequested(projectId: string): boolean {
  return stopSignals.has(projectId);
}

export function isProjectRunning(projectId: string): boolean {
  return activeRunLoops.has(projectId);
}

function addSpendEntry(
  project: Project,
  entry: Omit<SpendEntry, 'id' | 'createdAt'>,
): void {
  project.spendLedger.unshift({
    ...entry,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
  });
}

function getCharacterRefAbsPaths(project: Project, scene: Scene): string[] {
  if (project.charactersSkipped) return [];
  const paths: string[] = [];
  for (const charId of scene.characterIds) {
    const ch = project.characters.find((c) => c.id === charId);
    if (!ch) continue;
    const chosen =
      ch.options.find((o) => o.id === ch.selectedImageId) ??
      ch.history.find((o) => o.id === ch.selectedImageId) ??
      ch.options[0];
    if (chosen?.localPath) {
      paths.push(chosen.localPath);
    }
  }
  return paths.slice(0, 3);
}

export async function generateImagesForScene(
  projectId: string,
  sceneId: string,
  optionCountOverride?: number,
): Promise<Project> {
  const project = await loadProject(projectId);
  if (!project) throw new Error('Project not found');
  const sceneIdx = project.scenes.findIndex((s) => s.id === sceneId);
  if (sceneIdx < 0) throw new Error('Scene not found');
  const scene = project.scenes[sceneIdx];

  const count = optionCountOverride ?? project.imageOptionCount ?? 2;
  const refs = getCharacterRefAbsPaths(project, scene);
  const fullPrompt = `${scene.imagePrompt || scene.storyboard}. Visual style: ${project.styleGuide.promptSuffix}`;

  const res = await generateImageOptionsUnified({
    prompt: fullPrompt,
    aspectRatio: project.setup.aspectRatio,
    variants: count,
    referenceImagePaths: refs,
    sceneIndex: scene.index,
    action: `Scene ${scene.index} image options (${count})`,
  });

  const newOptions: AssetVersion[] = [];
  for (let i = 0; i < res.images.length; i++) {
    const img = res.images[i];
    const assetId = `img-${randomUUID().slice(0, 8)}`;
    const filename = `scene-${scene.index}-${assetId}.${img.ext}`;
    const saved = await writeProjectMedia(projectId, 'images', filename, img.buffer);
    const version: AssetVersion = {
      id: assetId,
      url: saved.url,
      localPath: saved.absPath,
      prompt: fullPrompt,
      accountId: res.account.id,
      accountName: res.account.nickname,
      model: res.model,
      credits: i === 0 ? res.credits : 0,
      costUsd: i === 0 ? res.costUsd : 0,
      createdAt: new Date().toISOString(),
    };
    newOptions.push(version);
  }

  // Non-destructive: push old options into imageHistory
  if (scene.imageOptions.length > 0) {
    scene.imageHistory = [...scene.imageOptions, ...scene.imageHistory].slice(0, 24);
  }
  if (optionCountOverride === 1 && scene.imageOptions.length > 0) {
    // "Add another option" appends rather than replacing
    scene.imageOptions = [...scene.imageOptions, ...newOptions];
  } else {
    scene.imageOptions = newOptions;
    scene.selectedImageId = newOptions[0]?.id;
  }
  scene.outdatedFlags.image = false;
  scene.error = undefined;

  addSpendEntry(project, {
    step: 6,
    action: `Scene ${scene.index} image options`,
    accountId: res.account.id,
    accountName: res.account.nickname,
    model: res.model,
    units: res.images.length,
    credits: res.credits,
    costUsd: res.costUsd,
    sceneIndex: scene.index,
  });

  const allSelected = project.scenes.every((s) => Boolean(s.selectedImageId));
  if (allSelected) {
    project.stepStatuses[6] = 'complete';
  }
  return saveProject(project);
}

export async function generateVideoForScene(
  projectId: string,
  sceneId: string,
  stepNum: StepId = 9,
): Promise<Project> {
  const project = await loadProject(projectId);
  if (!project) throw new Error('Project not found');
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error('Scene not found');

  const selectedImg =
    scene.imageOptions.find((o) => o.id === scene.selectedImageId) ??
    scene.imageHistory.find((o) => o.id === scene.selectedImageId);
  if (!selectedImg?.localPath) {
    throw new Error(`Scene ${scene.index} has no selected starting image yet.`);
  }

  scene.status = 'generating';
  scene.error = undefined;
  await saveProject(project);

  try {
    const motionPrompt = `${scene.videoPrompt || scene.storyboard}. Visual style: ${project.styleGuide.promptSuffix}. Clean visuals only, no text overlays or captions.`;
    const res = await generateVideo5sUnified({
      prompt: motionPrompt,
      aspectRatio: project.setup.aspectRatio,
      firstFrameAbsPath: selectedImg.localPath,
      sceneIndex: scene.index,
      action: `Scene ${scene.index} 5s video clip`,
    });

    const assetId = `vid-${randomUUID().slice(0, 8)}`;
    const saved = await writeProjectMedia(
      projectId,
      'videos',
      `scene-${scene.index}-${assetId}.mp4`,
      res.videoBuffer,
    );

    const clip: AssetVersion = {
      id: assetId,
      url: saved.url,
      localPath: saved.absPath,
      prompt: motionPrompt,
      accountId: res.account.id,
      accountName: res.account.nickname,
      model: res.model,
      credits: res.credits,
      costUsd: res.costUsd,
      createdAt: new Date().toISOString(),
    };

    const latestProject = (await loadProject(projectId)) ?? project;
    const targetScene = latestProject.scenes.find((s) => s.id === sceneId);
    if (!targetScene) throw new Error('Scene vanished during save');

    if (targetScene.videoClip) {
      targetScene.videoHistory = [targetScene.videoClip, ...targetScene.videoHistory].slice(0, 12);
    }
    targetScene.videoClip = clip;
    targetScene.status = 'ready';
    targetScene.error = undefined;
    targetScene.outdatedFlags.video = false;

    addSpendEntry(latestProject, {
      step: stepNum,
      action: stepNum === 8 ? `Pilot Scene ${targetScene.index} 5s clip` : `Scene ${targetScene.index} 5s clip`,
      accountId: res.account.id,
      accountName: res.account.nickname,
      model: res.model,
      units: 1,
      credits: res.credits,
      costUsd: res.costUsd,
      sceneIndex: targetScene.index,
    });

    const eligibleScenes = latestProject.scenes.filter((s) => Boolean(s.selectedImageId));
    if (
      eligibleScenes.length > 0 &&
      eligibleScenes.every((s) => s.videoClip && !s.outdatedFlags.video)
    ) {
      latestProject.stepStatuses[9] = 'complete';
    }

    return saveProject(latestProject);
  } catch (err) {
    const latestProject = (await loadProject(projectId)) ?? project;
    const targetScene = latestProject.scenes.find((s) => s.id === sceneId);
    if (targetScene) {
      if (isAbortError(err)) {
        targetScene.status = targetScene.videoClip ? 'ready' : 'pending';
        targetScene.error = undefined;
      } else {
        targetScene.status = 'failed';
        targetScene.error = err instanceof Error ? err.message : String(err);
      }
      await saveProject(latestProject);
    }
    throw err;
  }
}

export async function generateNarrationForScene(
  projectId: string,
  sceneId: string,
  stepNum: StepId = 10,
): Promise<Project> {
  const project = await loadProject(projectId);
  if (!project) throw new Error('Project not found');
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error('Scene not found');

  const res = await synthesizeVoiceWav({
    text: scene.narration,
    voice: project.setup.voice,
    deliveryStyle: project.setup.deliveryStyle,
    sceneIndex: scene.index,
    action: `Scene ${scene.index} voiceover`,
  });

  const assetId = `aud-${randomUUID().slice(0, 8)}`;
  const saved = await writeProjectMedia(
    projectId,
    'audio',
    `scene-${scene.index}-${assetId}.wav`,
    res.wavBuffer,
  );
  const audioDurationSec = await probeMediaDurationSec(saved.absPath);

  const latestProject = (await loadProject(projectId)) ?? project;
  const targetScene = latestProject.scenes.find((s) => s.id === sceneId);
  if (!targetScene) throw new Error('Scene not found');

  if (targetScene.audioClip) {
    targetScene.audioHistory = [targetScene.audioClip, ...targetScene.audioHistory].slice(0, 12);
  }
  targetScene.audioClip = {
    id: assetId,
    url: saved.url,
    localPath: saved.absPath,
    accountId: res.account.id,
    accountName: res.account.nickname,
    model: res.model,
    credits: 0,
    costUsd: 0.005,
    createdAt: new Date().toISOString(),
  };
  targetScene.audioDurationSec = Number(audioDurationSec.toFixed(2));
  targetScene.outdatedFlags.audio = false;

  addSpendEntry(latestProject, {
    step: stepNum,
    action: `Scene ${targetScene.index} TTS`,
    accountId: res.account.id,
    accountName: res.account.nickname,
    model: res.model,
    units: 1,
    credits: 0,
    costUsd: 0.005,
    sceneIndex: targetScene.index,
  });

  return saveProject(latestProject);
}

export async function syncAndStitchProject(projectId: string): Promise<Project> {
  const project = await loadProject(projectId);
  if (!project) throw new Error('Project not found');

  const scenesToStitch = project.scenes.filter((s) => Boolean(s.videoClip?.localPath));
  if (scenesToStitch.length === 0) {
    throw new Error('No rendered video clips found to stitch.');
  }

  const syncedPaths: string[] = [];
  const mediaRoot = projectMediaDir(projectId);
  const syncedDir = resolveInside(mediaRoot, 'synced');
  await fs.mkdir(syncedDir, { recursive: true });

  for (const scene of scenesToStitch) {
    throwIfAborted();
    if (!scene.videoClip?.localPath || !scene.audioClip?.localPath) {
      throw new Error(`Scene ${scene.index} is missing video or narration audio.`);
    }
    const outName = `synced-scene-${scene.index}-${randomUUID().slice(0, 6)}.mp4`;
    const outPath = resolveInside(syncedDir, outName);
    await syncSceneClipToAudio({
      videoPath: scene.videoClip.localPath,
      audioPath: scene.audioClip.localPath,
      outputPath: outPath,
      aspectRatio: project.setup.aspectRatio,
    });
    scene.syncedClipUrl = `/api/media/${projectId}/synced/${outName}`;
    syncedPaths.push(outPath);
  }

  throwIfAborted();
  const finalName = `final-export-${Date.now()}.mp4`;
  const exportsDir = resolveInside(mediaRoot, 'exports');
  await fs.mkdir(exportsDir, { recursive: true });
  const finalAbsPath = resolveInside(exportsDir, finalName);

  await stitchSyncedClipsToMp4({
    syncedClipPaths: syncedPaths,
    outputPath: finalAbsPath,
  });

  project.finalVideoUrl = `/api/media/${projectId}/exports/${finalName}`;
  project.finalVideoUpdatedAt = new Date().toISOString();
  project.stepStatuses[10] = 'complete';
  return saveProject(project);
}

export async function runBatchInBackground(
  projectId: string,
  taskType: 'scene_images' | 'full_video' | 'narration_stitch',
): Promise<void> {
  if (activeRunLoops.has(projectId)) {
    throw new Error('A background job is already running for this project.');
  }
  activeRunLoops.add(projectId);
  stopSignals.delete(projectId);
  const controller = new AbortController();
  runControllers.set(projectId, controller);

  try {
    await runWithAbortSignal(controller.signal, async () => {
      let project = await loadProject(projectId);
      if (!project) throw new Error('Project not found');

      const eligibleScenes =
        taskType === 'scene_images'
          ? project.scenes
          : taskType === 'full_video'
            ? project.scenes.filter((s) => Boolean(s.selectedImageId))
            : project.scenes.filter((s) => Boolean(s.videoClip?.localPath));

      if (taskType === 'full_video' && eligibleScenes.length === 0) {
        throw new Error('No scenes have a selected starting image yet. Generate scene images in Step 06 first.');
      }
      if (taskType === 'narration_stitch' && eligibleScenes.length === 0) {
        throw new Error('No rendered video clips found. Generate video clips before narration and stitching.');
      }

      const targets = eligibleScenes.filter((s) => {
        if (taskType === 'scene_images') {
          return s.imageOptions.length === 0 || Boolean(s.outdatedFlags.image);
        }
        if (taskType === 'full_video') {
          return !s.videoClip || s.status === 'failed' || Boolean(s.outdatedFlags.video);
        }
        return !s.audioClip || Boolean(s.outdatedFlags.audio);
      });

      const batchTotal = eligibleScenes.length;

      project.job = {
        running: true,
        stopRequested: false,
        taskType,
        totalUnits: batchTotal,
        completedUnits: batchTotal - targets.length,
        currentLabel: `Starting ${taskType.replace('_', ' ')}...`,
        lastError: undefined,
        pausedReason: undefined,
      };
      project = await saveProject(project);

      for (const scene of targets) {
        if (stopSignals.has(projectId) || controller.signal.aborted) {
          const latest = (await loadProject(projectId)) ?? project;
          latest.job = {
            ...latest.job,
            running: false,
            stopRequested: false,
            pausedReason: `Stopped by user before Scene ${scene.index}. Click Resume to continue.`,
          };
          await saveProject(latest);
          return;
        }

        const pre = (await loadProject(projectId)) ?? project;
        pre.job = {
          ...pre.job,
          running: true,
          stopRequested: stopSignals.has(projectId),
          currentLabel:
            taskType === 'scene_images'
              ? `Generating images for Scene ${scene.index} of ${pre.scenes.length}`
              : taskType === 'full_video'
                ? `Rendering 5s video for Scene ${scene.index} of ${pre.scenes.length}`
                : `Generating narration for Scene ${scene.index} of ${pre.scenes.length}`,
        };
        await saveProject(pre);

        if (taskType === 'scene_images') {
          project = await generateImagesForScene(projectId, scene.id);
        } else if (taskType === 'full_video') {
          project = await generateVideoForScene(projectId, scene.id, 9);
        } else {
          project = await generateNarrationForScene(projectId, scene.id, 10);
        }

        project.job.completedUnits = Math.min(
          batchTotal,
          project.job.completedUnits + 1,
        );
        await saveProject(project);
      }

      if (taskType === 'narration_stitch') {
        throwIfAborted(controller.signal);
        const preStitch = (await loadProject(projectId)) ?? project;
        preStitch.job.currentLabel = 'Syncing clips & stitching final MP4...';
        await saveProject(preStitch);
        project = await syncAndStitchProject(projectId);
      }

      const doneProject = (await loadProject(projectId)) ?? project;
      doneProject.job = {
        running: false,
        stopRequested: false,
        taskType,
        totalUnits: batchTotal,
        completedUnits: batchTotal,
        currentLabel: 'Completed',
      };
      await saveProject(doneProject);
    });
  } catch (err) {
    const latest = await loadProject(projectId);
    if (latest) {
      if (isAbortError(err) || stopSignals.has(projectId) || controller.signal.aborted) {
        latest.job = {
          ...latest.job,
          running: false,
          stopRequested: false,
          lastError: undefined,
          pausedReason: 'Stopped by user. Click Resume to continue from breakpoint.',
        };
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        latest.job = {
          ...latest.job,
          running: false,
          stopRequested: false,
          lastError: msg,
          pausedReason:
            err instanceof AllAccountsExhaustedError
              ? msg
              : `Paused at error: ${msg}`,
        };
      }
      await saveProject(latest);
    }
  } finally {
    activeRunLoops.delete(projectId);
    stopSignals.delete(projectId);
    runControllers.delete(projectId);
  }
}

export function clearStaleJobState(project: Project): Project {
  if (project.job.running && !activeRunLoops.has(project.id)) {
    project.job.running = false;
    project.job.stopRequested = false;
    project.job.pausedReason =
      project.job.pausedReason || 'Server restarted during run. Click Resume to continue from breakpoint.';
  } else if (project.job.running && stopSignals.has(project.id)) {
    project.job.stopRequested = true;
  }
  return project;
}
