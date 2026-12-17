import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import type {
  AppSettings,
  AspectRatio,
  CharacterEntry,
  FailoverAccount,
  GeminiVoice,
  Project,
  StyleGuide,
  TextAnalysisModel,
  YouTubeSource,
} from './src/types.ts';
import {
  isAbortError,
  runWithRequestAbort,
  throwIfAborted,
} from './server/abortContext.ts';
import {
  clearAccountCooldown,
  clearAllCooldowns,
  getLiveFailoverStatus,
} from './server/failover.ts';
import {
  generateImageOptionsUnified,
  inspectFlowAccount,
} from './server/flowBridge.ts';
import {
  generateJsonWithGemini,
  getOrCreateVoiceSample,
  synthesizeVoiceWav,
  testGeminiEnvAccount,
} from './server/gemini.ts';
import { syncSceneClipToAudio } from './server/media.ts';
import { estimatePipelineCost } from './server/presets.ts';
import {
  clearStaleJobState,
  generateImagesForScene,
  generateNarrationForScene,
  generateVideoForScene,
  requestProjectStop,
  runBatchInBackground,
  syncAndStitchProject,
} from './server/runner.ts';
import {
  assertSafeId,
  createProject,
  deleteProject,
  ensureDataDirs,
  listProjects,
  loadProject,
  loadSavedStyles,
  loadSettings,
  projectMediaDir,
  resolveInside,
  sanitizeSettingsForClient,
  saveCustomStyle,
  saveProject,
  saveSettings,
  writeProjectMedia,
} from './server/storage.ts';
import {
  analyzeSourcesToBrief,
  extractYouTubeVideoId,
  fetchTranscriptForVideo,
  searchYouTubeSources,
} from './server/youtube.ts';

const PORT = 3000;

function resolveTextModel(raw: unknown): TextAnalysisModel {
  return raw === 'gemini-4-hydrogen' ? 'gemini-4-hydrogen' : 'gemini-3.5-flash-lite';
}

function sendRouteError(res: express.Response, err: unknown, status = 500): void {
  if (res.headersSent) return;
  if (isAbortError(err)) {
    res.status(499).json({ aborted: true, error: 'Stopped by user.' });
    return;
  }
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

async function startServer() {
  await ensureDataDirs();
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  // Health & cost preview
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'Chalchitra Studio' });
  });

  app.get('/api/cost-estimate', (req, res) => {
    const lengthSec = Math.max(30, Math.min(900, Number(req.query.lengthSec ?? 60)));
    const imageOptions = Math.max(1, Math.min(4, Number(req.query.imageOptions ?? 2)));
    res.json(estimatePipelineCost(lengthSec, imageOptions));
  });

  // Safe media file delivery (with byte-range support for MP4 scrubbing)
  app.get('/api/media/:projectId/:subdir/:filename', async (req, res) => {
    try {
      const projectId = assertSafeId(req.params.projectId, 'projectId');
      const safeSubdir = req.params.subdir.replace(/[^a-zA-Z0-9_-]/g, '');
      const safeFilename = path.basename(req.params.filename);
      const absPath = resolveInside(projectMediaDir(projectId), safeSubdir, safeFilename);
      await fs.access(absPath);
      res.sendFile(absPath);
    } catch {
      res.status(404).json({ error: 'Media file not found' });
    }
  });

  // Projects CRUD
  app.get('/api/projects', async (_req, res) => {
    try {
      const projects = await listProjects();
      res.json({ projects });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name : 'New Video Project';
      const project = await createProject(name);
      res.status(201).json({ project });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id', async (req, res) => {
    try {
      const loaded = await loadProject(req.params.id);
      if (!loaded) return res.status(404).json({ error: 'Project not found' });
      const project = clearStaleJobState(loaded);
      res.json({ project });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/projects/:id', async (req, res) => {
    try {
      const existing = await loadProject(req.params.id);
      if (!existing) return res.status(404).json({ error: 'Project not found' });
      const incoming = req.body as Partial<Project>;
      const merged: Project = {
        ...existing,
        ...incoming,
        id: existing.id,
        createdAt: existing.createdAt,
      };
      const saved = await saveProject(merged);
      res.json({ project: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/projects/:id', async (req, res) => {
    try {
      await deleteProject(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Settings & Multi-Account Failover Chain
  app.get('/api/settings', async (_req, res) => {
    try {
      const settings = await loadSettings();
      res.json({ settings: sanitizeSettingsForClient(settings) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/settings', async (req, res) => {
    try {
      const current = await loadSettings();
      const incoming = req.body as Partial<AppSettings>;
      const incomingAccounts: FailoverAccount[] = Array.isArray(incoming.accounts)
        ? incoming.accounts.map((acc, index) => {
            const prev = current.accounts.find((p) => p.id === acc.id);
            const resolvedToken =
              acc.flowToken === '••••••••' ? prev?.flowToken : acc.flowToken;
            return {
              ...prev,
              ...acc,
              priority: index + 1,
              flowToken: resolvedToken,
            };
          })
        : current.accounts;

      const updated = await saveSettings({
        ...current,
        accounts: incomingAccounts,
      });
      res.json({ settings: sanitizeSettingsForClient(updated) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/failover/live', (_req, res) => {
    res.json({ live: getLiveFailoverStatus() });
  });

  app.post('/api/settings/clear-all-cooldowns', async (_req, res) => {
    try {
      await clearAllCooldowns();
      const settings = await loadSettings();
      res.json({ settings: sanitizeSettingsForClient(settings) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/settings/accounts/:accountId/clear-cooldown', async (req, res) => {
    try {
      await clearAccountCooldown(req.params.accountId);
      const settings = await loadSettings();
      res.json({ settings: sanitizeSettingsForClient(settings) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/settings/accounts/:accountId/check', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const settings = await loadSettings();
        const acc = settings.accounts.find((a) => a.id === req.params.accountId);
        if (!acc) return res.status(404).json({ error: 'Account not found' });

        if (acc.provider === 'gemini_env') {
          const status = await testGeminiEnvAccount(acc);
          acc.lastCheckedAt = new Date().toISOString();
          acc.lastCredits = null;
          acc.lastPlan = status.plan ?? null;
          if (status.reachable) {
            acc.cooldownUntil = undefined;
            acc.cooldownReason = undefined;
            acc.lastError = undefined;
          } else {
            acc.lastError = status.error?.slice(0, 300);
          }
          await saveSettings(settings);
          res.json({ status, settings: sanitizeSettingsForClient(settings) });
          return;
        }

        const status = await inspectFlowAccount(acc);
        acc.lastCheckedAt = new Date().toISOString();
        acc.lastCredits = status.creditsLeft ?? null;
        acc.lastPlan = status.plan ?? null;
        if (status.reachable) {
          acc.cooldownUntil = undefined;
          acc.cooldownReason = undefined;
          acc.lastError = undefined;
        } else {
          acc.lastError = status.error;
        }
        await saveSettings(settings);

        res.json({ status, settings: sanitizeSettingsForClient(settings) });
      });
    } catch (err) {
      sendRouteError(res, err, 400);
    }
  });

  // Voice Preview (Gemini 3.8 Flash-Lite TTS with local WAV caching)
  app.post('/api/voice/preview', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const voice = (req.body?.voice || 'Kore') as GeminiVoice;
        const deliveryStyle = typeof req.body?.deliveryStyle === 'string' ? req.body.deliveryStyle : '';
        const sample = await getOrCreateVoiceSample({ voice, deliveryStyle });
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-Voice-Cached', String(sample.cached));
        res.setHeader('X-Voice-Account', sample.accountName);
        res.send(sample.wavBuffer);
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Styles
  app.get('/api/styles', async (_req, res) => {
    const styles = await loadSavedStyles();
    res.json({ styles });
  });

  app.post('/api/styles', async (req, res) => {
    try {
      const style = req.body as StyleGuide;
      const styles = await saveCustomStyle(style);
      res.json({ styles });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/styles/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const description = String(req.body?.description || '').trim();
        if (!description) return res.status(400).json({ error: 'Style description is required' });
        const requestedModel = resolveTextModel(req.body?.model);
        const { data } = await generateJsonWithGemini<Omit<StyleGuide, 'id' | 'isCustom'>>({
          action: 'Generate structured visual style guide',
          model: requestedModel,
          systemInstruction:
            'Convert a plain-language visual description into a concise, production-ready visual style guide for consistent storyboard, character, and video prompts.',
          prompt: `Create a structured visual style guide from this description:\n"${description}"`,
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              summary: { type: 'string' },
              palette: { type: 'string' },
              lighting: { type: 'string' },
              framing: { type: 'string' },
              texture: { type: 'string' },
              mood: { type: 'string' },
              promptSuffix: { type: 'string' },
            },
            required: ['name', 'summary', 'palette', 'lighting', 'framing', 'texture', 'mood', 'promptSuffix'],
          },
        });
        const style: StyleGuide = {
          ...data,
          id: `style-${randomUUID().slice(0, 8)}`,
          isCustom: true,
        };
        res.json({ style });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Step 03: YouTube Research
  app.post('/api/projects/:id/research/search', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const totalCount = Number(req.body?.totalCount ?? 10);
        const customTopic = typeof req.body?.topic === 'string' ? req.body.topic : project.setup.topic;
        if (!customTopic.trim()) {
          return res.status(400).json({ error: 'Topic is required before running research.' });
        }
        const requestedModel = resolveTextModel(req.body?.model);

        const { sources, method } = await searchYouTubeSources({
          topic: customTopic,
          angle: project.setup.topicAngle,
          totalCount,
          model: requestedModel,
        });

        // Pull transcripts automatically for found sources
        const enriched: YouTubeSource[] = [];
        for (const src of sources) {
          throwIfAborted();
          if (src.videoId) {
            const t = await fetchTranscriptForVideo(src.videoId);
            enriched.push({
              ...src,
              title: t.title || src.title,
              channel: t.channel || src.channel,
              transcript: t.transcript ?? undefined,
              transcriptStatus: t.transcript ? 'ready' : 'missing',
            });
          } else {
            enriched.push({ ...src, transcriptStatus: 'missing' });
          }
        }

        project.researchSources = enriched;
        const saved = await saveProject(project);
        res.json({ project: saved, method });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  app.post('/api/projects/:id/research/add-url', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const url = String(req.body?.url || '').trim();
        const videoId = extractYouTubeVideoId(url);
        if (!videoId) {
          return res.status(400).json({ error: 'Please enter a valid YouTube video URL or 11-character ID.' });
        }
        const fetched = await fetchTranscriptForVideo(videoId);
        const source: YouTubeSource = {
          id: `yt-${randomUUID().slice(0, 8)}`,
          videoId,
          title: fetched.title || `YouTube Video (${videoId})`,
          channel: fetched.channel || 'YouTube Creator',
          url: `https://www.youtube.com/watch?v=${videoId}`,
          bucket: 'manual',
          transcript: fetched.transcript ?? undefined,
          transcriptStatus: fetched.transcript ? 'ready' : 'missing',
          included: true,
        };
        project.researchSources = [source, ...project.researchSources];
        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 400);
    }
  });

  app.post('/api/projects/:id/research/analyze', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        if (project.researchSources.filter((s) => s.included).length === 0) {
          return res.status(400).json({ error: 'Include at least one YouTube source before analyzing.' });
        }
        const requestedModel = resolveTextModel(req.body?.model);
        const { brief, costUsd, accountName, model } = await analyzeSourcesToBrief({
          topic: project.setup.topic,
          angle: project.setup.topicAngle,
          targetLengthSec: project.setup.targetLengthSec,
          sources: project.researchSources,
          model: requestedModel,
        });
        project.researchBrief = brief;
        project.stepStatuses[3] = 'complete';
        project.spendLedger.unshift({
          id: randomUUID(),
          step: 3,
          action: 'YouTube transcript analysis',
          accountId: 'gemini',
          accountName,
          model,
          units: project.researchSources.filter((s) => s.included).length,
          credits: 0,
          costUsd,
          createdAt: new Date().toISOString(),
        });
        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Step 04: Script & Storyboard
  app.post('/api/projects/:id/script/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const totalSec = project.setup.targetLengthSec;
        const sceneCount = Math.max(1, Math.ceil(totalSec / 5));
        const requestedModel = resolveTextModel(req.body?.model);

        const schema = {
          type: 'object',
          properties: {
            videoTitle: { type: 'string' },
            openingHook: { type: 'string' },
            narrativeArc: { type: 'string' },
            chapters: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  title: { type: 'string' },
                  summary: { type: 'string' },
                },
                required: ['id', 'title', 'summary'],
              },
            },
            scenes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  chapterId: { type: 'string' },
                  title: { type: 'string' },
                  narration: { type: 'string' },
                  storyboard: { type: 'string' },
                  characterNames: { type: 'array', items: { type: 'string' } },
                },
                required: ['chapterId', 'title', 'narration', 'storyboard', 'characterNames'],
              },
            },
          },
          required: ['videoTitle', 'openingHook', 'narrativeArc', 'chapters', 'scenes'],
        };

        const briefText = project.researchBrief
          ? `Recommended angle: ${project.researchBrief.recommendedAngle}\nHooks: ${project.researchBrief.hookPatterns.join('; ')}\nKey points: ${project.researchBrief.keyPointsCovered.join('; ')}\nGaps: ${project.researchBrief.contentGapsAndAngles.join('; ')}\nTone: ${project.researchBrief.tone}`
          : `Topic: ${project.setup.topic}`;

        const { data, account, model: usedModel } = await generateJsonWithGemini<{
          videoTitle: string;
          openingHook: string;
          narrativeArc: string;
          chapters: Array<{ id: string; title: string; summary: string }>;
          scenes: Array<{
            chapterId: string;
            title: string;
            narration: string;
            storyboard: string;
            characterNames: string[];
          }>;
        }>({
          action: `Generate ${sceneCount}-scene script & storyboard`,
          model: requestedModel,
          systemInstruction:
            'You are a viral YouTube documentary scriptwriter and storyboard director. Write 100% original narration. Every scene is at most 5 seconds (11 to 15 spoken words) and MUST introduce a distinct new visual at every scene boundary. Group scenes into clear narrative chapters.',
          prompt: `Create an original ${sceneCount}-scene script (${totalSec} seconds total, ${project.setup.aspectRatio} framing).
Topic: ${project.setup.topic} (${project.setup.topicAngle || 'general audience'})
Visual Style: ${project.styleGuide.name} — ${project.styleGuide.summary}
Research Insights:\n${briefText}

Requirements:
- Return EXACTLY ${sceneCount} scenes.
- Each scene's narration must be 11–15 words so it speaks cleanly in <= 5 seconds.
- Every scene must change the visual on screen cleanly.`,
          schema,
        });

        // Build character directory entries from referenced names
        const charMap = new Map<string, CharacterEntry>();
        for (const existingChar of project.characters) {
          charMap.set(existingChar.name.toLowerCase(), existingChar);
        }
        for (const sc of data.scenes) {
          for (const name of sc.characterNames) {
            const clean = name.trim();
            if (!clean) continue;
            const key = clean.toLowerCase();
            if (!charMap.has(key)) {
              charMap.set(key, {
                id: `char-${randomUUID().slice(0, 8)}`,
                name: clean,
                role: 'character',
                description: `${clean}, designed in ${project.styleGuide.name} style (${project.styleGuide.palette}).`,
                options: [],
                history: [],
                approved: false,
              });
            }
          }
        }

        const fallbackChapterId = data.chapters[0]?.id || 'ch-1';
        project.videoTitle = data.videoTitle;
        project.openingHook = data.openingHook;
        project.narrativeArc = data.narrativeArc;
        project.chapters =
          data.chapters.length > 0
            ? data.chapters
            : [{ id: 'ch-1', title: 'Chapter 1', summary: data.narrativeArc }];
        project.characters = Array.from(charMap.values());
        project.scenes = data.scenes.slice(0, sceneCount).map((sc, idx) => {
          const isLast = idx === sceneCount - 1;
          const remainder = totalSec % 5;
          const durationSec = isLast && remainder > 0 ? remainder : 5;
          const characterIds = sc.characterNames
            .map((n) => charMap.get(n.trim().toLowerCase())?.id)
            .filter((id): id is string => Boolean(id));
          return {
            id: `sc-${randomUUID().slice(0, 8)}`,
            index: idx + 1,
            chapterId: data.chapters.some((c) => c.id === sc.chapterId)
              ? sc.chapterId
              : fallbackChapterId,
            title: sc.title,
            durationSec,
            narration: sc.narration,
            storyboard: sc.storyboard,
            characterIds,
            imagePrompt: `${sc.storyboard}. Framing: ${project.styleGuide.framing}.`,
            imageOptions: [],
            imageHistory: [],
            videoPrompt: `Subtle cinematic motion matching: ${sc.narration}. Camera moves smoothly across ${sc.storyboard}.`,
            videoHistory: [],
            audioHistory: [],
            status: 'pending',
            outdatedFlags: {},
          };
        });

        const scriptCost =
          usedModel === 'gemini-4-hydrogen'
            ? Number((0.02 + project.scenes.length * 0.001).toFixed(3))
            : Number((0.003 + project.scenes.length * 0.0003).toFixed(3));

        project.stepStatuses[4] = 'complete';
        project.spendLedger.unshift({
          id: randomUUID(),
          step: 4,
          action: `Generate ${project.scenes.length}-scene script`,
          accountId: account.id,
          accountName: account.nickname,
          model: usedModel,
          units: project.scenes.length,
          credits: 0,
          costUsd: scriptCost,
          createdAt: new Date().toISOString(),
        });

        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  app.post('/api/projects/:id/script/scene/:sceneId/regenerate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const scene = project.scenes.find((s) => s.id === req.params.sceneId);
        if (!scene) return res.status(404).json({ error: 'Scene not found' });
        const requestedModel = resolveTextModel(req.body?.model);

        const { data } = await generateJsonWithGemini<{
          title: string;
          narration: string;
          storyboard: string;
        }>({
          action: `Regenerate Scene ${scene.index}`,
          model: requestedModel,
          systemInstruction:
            'Rewrite a single 5-second video scene (11–15 words narration) with a fresh, distinct visual storyboard.',
          prompt: `Video topic: ${project.setup.topic}\nStyle: ${project.styleGuide.name}\nScene ${scene.index} current title: ${scene.title}\nCurrent narration: ${scene.narration}\nNote: ${req.body?.note || 'Make it punchier and visually vivid.'}`,
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              narration: { type: 'string' },
              storyboard: { type: 'string' },
            },
            required: ['title', 'narration', 'storyboard'],
          },
        });

        scene.title = data.title;
        scene.narration = data.narration;
        scene.storyboard = data.storyboard;
        scene.imagePrompt = `${data.storyboard}. Framing: ${project.styleGuide.framing}.`;
        scene.videoPrompt = `Subtle cinematic motion matching: ${data.narration}. Camera moves smoothly across ${data.storyboard}.`;
        scene.outdatedFlags = {
          image: scene.imageOptions.length > 0,
          videoPrompt: true,
          video: Boolean(scene.videoClip),
          audio: Boolean(scene.audioClip),
        };

        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Step 05: Character Sheet reference image generation
  app.post('/api/projects/:id/characters/:charId/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const ch = project.characters.find((c) => c.id === req.params.charId);
        if (!ch) return res.status(404).json({ error: 'Character not found' });

        const variants = Math.max(1, Math.min(4, Number(req.body?.variants ?? 2)));
        const prompt = `Character reference sheet portrait for ${ch.name} (${ch.role}): ${ch.description}. Consistent full-detail design, neutral studio backdrop. Style: ${project.styleGuide.promptSuffix}`;
        const result = await generateImageOptionsUnified({
          prompt,
          aspectRatio: '16:9',
          variants,
          action: `Character reference (${ch.name})`,
        });

        const newOptions = [];
        for (let i = 0; i < result.images.length; i++) {
          const img = result.images[i];
          const assetId = `charimg-${randomUUID().slice(0, 8)}`;
          const savedMedia = await writeProjectMedia(
            project.id,
            'characters',
            `${ch.id}-${assetId}.${img.ext}`,
            img.buffer,
          );
          newOptions.push({
            id: assetId,
            url: savedMedia.url,
            localPath: savedMedia.absPath,
            prompt,
            accountId: result.account.id,
            accountName: result.account.nickname,
            model: result.model,
            credits: i === 0 ? result.credits : 0,
            costUsd: i === 0 ? result.costUsd : 0,
            createdAt: new Date().toISOString(),
          });
        }

        if (ch.options.length > 0) {
          ch.history = [...ch.options, ...ch.history].slice(0, 16);
        }
        ch.options = newOptions;
        ch.selectedImageId = newOptions[0]?.id;
        ch.approved = true;

        project.spendLedger.unshift({
          id: randomUUID(),
          step: 5,
          action: `Character sheet (${ch.name})`,
          accountId: result.account.id,
          accountName: result.account.nickname,
          model: result.model,
          units: newOptions.length,
          credits: result.credits,
          costUsd: result.costUsd,
          createdAt: new Date().toISOString(),
        });

        if (project.characters.every((c) => c.approved)) {
          project.stepStatuses[5] = 'complete';
        }

        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Step 06: Scene Images
  app.post('/api/projects/:id/images/scene/:sceneId/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const override = req.body?.optionCount ? Number(req.body.optionCount) : undefined;
        const project = await generateImagesForScene(req.params.id, req.params.sceneId, override);
        res.json({ project });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  app.post('/api/projects/:id/images/batch', async (req, res) => {
    try {
      const project = await loadProject(req.params.id);
      if (!project) return res.status(404).json({ error: 'Project not found' });
      void runBatchInBackground(project.id, 'scene_images');
      res.json({ started: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Step 07: Video Prompts
  app.post('/api/projects/:id/video-prompts/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const requestedModel = resolveTextModel(req.body?.model);

        const readyScenes = project.scenes.filter((s) => Boolean(s.selectedImageId));
        const targetScenes = readyScenes.length > 0 ? readyScenes : project.scenes;

        const sceneInputs = targetScenes.map((s) => ({
          index: s.index,
          title: s.title,
          narration: s.narration,
          storyboard: s.storyboard,
        }));

        const { data, account, model: usedModel } = await generateJsonWithGemini<{
          prompts: Array<{ index: number; videoPrompt: string }>;
        }>({
          action: 'Generate 5s video motion prompts',
          model: requestedModel,
          systemInstruction:
            'Write one concise 5-second image-to-video motion prompt per scene. Describe physical subject motion, lighting shift, and subtle camera move anchored on the starting frame. Do not ask for text or subtitles.',
          prompt: `Visual Style: ${project.styleGuide.name} (${project.styleGuide.framing})\nScenes:\n${JSON.stringify(sceneInputs)}`,
          schema: {
            type: 'object',
            properties: {
              prompts: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    index: { type: 'integer' },
                    videoPrompt: { type: 'string' },
                  },
                  required: ['index', 'videoPrompt'],
                },
              },
            },
            required: ['prompts'],
          },
        });

        const byIndex = new Map(data.prompts.map((p) => [p.index, p.videoPrompt]));
        project.scenes = project.scenes.map((s) =>
          byIndex.has(s.index)
            ? {
                ...s,
                videoPrompt: byIndex.get(s.index) || s.videoPrompt,
                outdatedFlags: { ...s.outdatedFlags, videoPrompt: false },
              }
            : s,
        );
        project.stepStatuses[7] = 'complete';
        project.spendLedger.unshift({
          id: randomUUID(),
          step: 7,
          action: 'Generate video prompts',
          accountId: account.id,
          accountName: account.nickname,
          model: usedModel,
          units: targetScenes.length,
          credits: 0,
          costUsd: usedModel === 'gemini-4-hydrogen' ? 0.01 : 0.002,
          createdAt: new Date().toISOString(),
        });

        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Step 08: Pilot Test
  app.post('/api/projects/:id/pilot/run', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        let project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const sceneId = String(req.body?.sceneId || project.scenes[0]?.id || '');
        const scene = project.scenes.find((s) => s.id === sceneId);
        if (!scene) return res.status(404).json({ error: 'Pilot scene not found' });

        project = await generateVideoForScene(project.id, scene.id, 8);
        throwIfAborted();
        project = await generateNarrationForScene(project.id, scene.id, 8);
        throwIfAborted();

        const updatedScene = project.scenes.find((s) => s.id === scene.id);
        if (!updatedScene?.videoClip?.localPath || !updatedScene?.audioClip?.localPath) {
          throw new Error('Pilot video or audio generation incomplete.');
        }

        const pilotSyncName = `pilot-synced-${randomUUID().slice(0, 6)}.mp4`;
        const syncedDir = resolveInside(projectMediaDir(project.id), 'synced');
        await fs.mkdir(syncedDir, { recursive: true });
        const outPath = resolveInside(syncedDir, pilotSyncName);
        await syncSceneClipToAudio({
          videoPath: updatedScene.videoClip.localPath,
          audioPath: updatedScene.audioClip.localPath,
          outputPath: outPath,
          aspectRatio: project.setup.aspectRatio,
        });

        project.pilot = {
          sceneId: updatedScene.id,
          videoClip: updatedScene.videoClip,
          audioClip: updatedScene.audioClip,
          syncedClipUrl: `/api/media/${project.id}/synced/${pilotSyncName}`,
          approved: false,
        };
        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  app.post('/api/projects/:id/pilot/approve', async (req, res) => {
    try {
      const project = await loadProject(req.params.id);
      if (!project) return res.status(404).json({ error: 'Project not found' });
      project.pilot.approved = true;
      project.pilot.approvedAt = new Date().toISOString();
      project.stepStatuses[8] = 'complete';
      if (project.activeStep < 9) project.activeStep = 9;
      const saved = await saveProject(project);
      res.json({ project: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Step 09: Full Video Generation
  app.post('/api/projects/:id/videos/batch', async (req, res) => {
    try {
      const project = await loadProject(req.params.id);
      if (!project) return res.status(404).json({ error: 'Project not found' });
      if (!project.pilot.approved) {
        return res.status(400).json({ error: 'Approve the Pilot Test (Step 08) before full video generation.' });
      }
      void runBatchInBackground(project.id, 'full_video');
      res.json({ started: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/videos/scene/:sceneId/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await generateVideoForScene(req.params.id, req.params.sceneId, 9);
        res.json({ project });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  // Step 10: Narration, Stitch & Publishing Details
  app.post('/api/projects/:id/stitch/run', async (req, res) => {
    try {
      const project = await loadProject(req.params.id);
      if (!project) return res.status(404).json({ error: 'Project not found' });
      void runBatchInBackground(project.id, 'narration_stitch');
      res.json({ started: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/stitch/restitch', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await syncAndStitchProject(req.params.id);
        res.json({ project });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  app.post('/api/projects/:id/publishing/generate', async (req, res) => {
    try {
      await runWithRequestAbort(req, res, async () => {
        const project = await loadProject(req.params.id);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const requestedModel = resolveTextModel(req.body?.model);

        const {
          data: textData,
          account: textAccount,
          model: usedTextModel,
        } = await generateJsonWithGemini<{
          titleOptions: string[];
          description: string;
          thumbnailPrompt: string;
        }>({
          action: 'Generate YouTube title options & description',
          model: requestedModel,
          systemInstruction:
            'Generate high-CTR YouTube titles, a crisp structured video description, and a vivid thumbnail image prompt aligned with the project visual style.',
          prompt: `Topic: ${project.setup.topic}
Video Title: ${project.videoTitle}
Opening Hook: ${project.openingHook}
Narrative Arc: ${project.narrativeArc}
Style: ${project.styleGuide.name} — ${project.styleGuide.promptSuffix}
Aspect Ratio: ${project.setup.aspectRatio}
Characters: ${project.characters.map((c) => `${c.name}: ${c.description}`).join('; ')}`,
          schema: {
            type: 'object',
            properties: {
              titleOptions: { type: 'array', items: { type: 'string' } },
              description: { type: 'string' },
              thumbnailPrompt: { type: 'string' },
            },
            required: ['titleOptions', 'description', 'thumbnailPrompt'],
          },
        });

        throwIfAborted();

        const thumbAspect: AspectRatio = project.setup.aspectRatio;
        const charRefs = project.charactersSkipped
          ? []
          : project.characters
              .map((c) => c.options.find((o) => o.id === c.selectedImageId)?.localPath)
              .filter((p): p is string => Boolean(p))
              .slice(0, 3);

        const thumbRes = await generateImageOptionsUnified({
          prompt: `${textData.thumbnailPrompt}. High-contrast focal composition, clean background, no cluttered small text. Style: ${project.styleGuide.promptSuffix}`,
          aspectRatio: thumbAspect,
          variants: 1,
          referenceImagePaths: charRefs,
          action: `Generate ${thumbAspect} thumbnail`,
        });

        const img = thumbRes.images[0];
        const assetId = `thumb-${randomUUID().slice(0, 8)}`;
        const savedMedia = await writeProjectMedia(
          project.id,
          'publishing',
          `thumbnail-${assetId}.${img.ext}`,
          img.buffer,
        );

        if (project.publishing.thumbnail) {
          project.publishing.thumbnailHistory = [
            project.publishing.thumbnail,
            ...project.publishing.thumbnailHistory,
          ].slice(0, 10);
        }

        project.publishing.titleOptions = textData.titleOptions;
        project.publishing.selectedTitle = textData.titleOptions[0] || project.videoTitle;
        project.publishing.description = textData.description;
        project.publishing.thumbnail = {
          id: assetId,
          url: savedMedia.url,
          localPath: savedMedia.absPath,
          prompt: textData.thumbnailPrompt,
          accountId: thumbRes.account.id,
          accountName: thumbRes.account.nickname,
          model: thumbRes.model,
          credits: thumbRes.credits,
          costUsd: thumbRes.costUsd,
          createdAt: new Date().toISOString(),
        };
        project.publishing.skipped = false;
        project.publishing.outdated = false;

        const copyCost = usedTextModel === 'gemini-4-hydrogen' ? 0.01 : 0.002;
        project.spendLedger.unshift({
          id: randomUUID(),
          step: 10,
          action: `Publishing copy & ${thumbAspect} thumbnail`,
          accountId: textAccount.id,
          accountName: `${textAccount.nickname} / ${thumbRes.account.nickname}`,
          model: `${usedTextModel} + ${thumbRes.model}`,
          units: 1,
          credits: thumbRes.credits,
          costUsd: Number((copyCost + thumbRes.costUsd).toFixed(3)),
          createdAt: new Date().toISOString(),
        });

        const saved = await saveProject(project);
        res.json({ project: saved });
      });
    } catch (err) {
      sendRouteError(res, err, 500);
    }
  });

  app.post('/api/projects/:id/job/stop', (req, res) => {
    requestProjectStop(req.params.id);
    res.json({ stopping: true });
  });

  // Vite dev middleware vs Production static serving
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Chalchitra Studio running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Chalchitra Studio server:', err);
  process.exit(1);
});
