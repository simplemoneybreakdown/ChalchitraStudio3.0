import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AspectRatio, FailoverAccount } from '../src/types.ts';
import { combineSignals, getActiveAbortSignal, isAbortError, throwIfAborted } from './abortContext.ts';
import { runWithFailover, updateLiveFailoverModel } from './failover.ts';
import {
  generateImageWithGeminiAccount,
  generateVideo5sWithGeminiAccount,
} from './gemini.ts';

function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === '169.254.169.254' || h === 'metadata.google.internal') return true;
  if (h === '127.0.0.1' || h === 'localhost' || h === '::1') return false; // Local flow-mcp allowed explicitly
  if (/^10\./.test(h) || /^192\.168\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

export function validateFlowBaseUrl(rawUrl?: string): URL {
  const candidate = (rawUrl || 'http://127.0.0.1:8787').trim();
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('flow-mcp URL must use http:// or https://');
  }
  if (isPrivateOrMetadataHost(parsed.hostname)) {
    throw new Error(`Blocked flow-mcp host: ${parsed.hostname}`);
  }
  if (
    parsed.protocol === 'http:' &&
    parsed.hostname !== '127.0.0.1' &&
    parsed.hostname !== 'localhost'
  ) {
    throw new Error('Non-localhost flow-mcp bridges must use https://');
  }
  return parsed;
}

async function resolveFlowToken(account: FailoverAccount): Promise<string> {
  if (account.flowToken && account.flowToken !== '••••••••') {
    return account.flowToken.trim();
  }
  const homeDir = account.flowHome?.trim()
    ? account.flowHome.trim().replace(/^~(?=\/|$)/, os.homedir())
    : path.join(os.homedir(), '.flow-mcp');
  const tokenPath = path.resolve(homeDir, 'token');
  try {
    const token = await fs.readFile(tokenPath, 'utf8');
    return token.trim();
  } catch {
    throw new Error(
      `Missing flow-mcp token for "${account.nickname}". Paste the token in Settings or ensure ${tokenPath} is readable locally.`,
    );
  }
}

async function callFlowApi<T>(
  account: FailoverAccount,
  method: string,
  body: unknown,
  timeoutMs = 55_000,
): Promise<T> {
  const baseUrl = validateFlowBaseUrl(account.flowUrl);
  const token = await resolveFlowToken(account);
  const target = new URL(`/api/${method}`, baseUrl);
  const res = await fetch(target, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-flow-token': token,
    },
    body: JSON.stringify(body ?? {}),
    signal: combineSignals(AbortSignal.timeout(timeoutMs), getActiveAbortSignal()),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `flow-mcp /api/${method} failed (${res.status})`);
  }
  return data;
}

async function uploadToFlow(account: FailoverAccount, absFilePath: string): Promise<string> {
  const baseUrl = validateFlowBaseUrl(account.flowUrl);
  const token = await resolveFlowToken(account);
  const fileBuffer = await fs.readFile(absFilePath);
  const target = new URL('/api/upload', baseUrl);
  target.searchParams.set('name', path.basename(absFilePath));
  const res = await fetch(target, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-flow-token': token,
    },
    body: new Uint8Array(fileBuffer),
    signal: combineSignals(AbortSignal.timeout(30_000), getActiveAbortSignal()),
  });
  const data = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!res.ok || !data.path) {
    throw new Error(data.error || `flow-mcp upload failed (${res.status})`);
  }
  return data.path;
}

async function downloadFlowMedia(account: FailoverAccount, remoteMediaPath: string): Promise<Buffer> {
  const baseUrl = validateFlowBaseUrl(account.flowUrl);
  const token = await resolveFlowToken(account);
  const target = new URL('/media', baseUrl);
  target.searchParams.set('path', remoteMediaPath);
  const res = await fetch(target, {
    headers: { 'x-flow-token': token },
    signal: combineSignals(AbortSignal.timeout(60_000), getActiveAbortSignal()),
  });
  if (!res.ok) {
    throw new Error(`Failed to download Flow media (${res.status})`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export interface FlowStatusResult {
  reachable: boolean;
  signedIn?: boolean;
  plan?: string | null;
  creditsLeft?: number | null;
  raw?: unknown;
  error?: string;
}

interface FlowStatusApiResponse {
  flow?: {
    url?: string;
    signedIn?: boolean;
    inProject?: boolean;
    hint?: string;
    plan?: string;
    credits_remaining?: number;
    composer?: string;
  };
  pacing?: string;
  output_root?: string;
  jobs?: FlowJobView[];
}

interface FlowJobView {
  id?: string;
  status?: string;
  project?: string;
  scene?: string;
  prompt?: string;
  attempts?: number;
  credits?: number;
  progress?: unknown;
  files?: string[];
  note?: string;
  error?: string;
  failed_scenes?: unknown;
}

export async function inspectFlowAccount(account: FailoverAccount): Promise<FlowStatusResult> {
  try {
    const baseUrl = validateFlowBaseUrl(account.flowUrl);
    const healthRes = await fetch(new URL('/api/health', baseUrl), {
      signal: combineSignals(AbortSignal.timeout(3_000), getActiveAbortSignal()),
    });
    if (!healthRes.ok) {
      return { reachable: false, error: `Health check HTTP ${healthRes.status}` };
    }
    const status = await callFlowApi<FlowStatusApiResponse>(
      account,
      'status',
      { detailed: true },
      20_000,
    );
    const flow = status.flow ?? {};
    const signedIn = flow.signedIn !== false;
    if (!signedIn) {
      return {
        reachable: false,
        signedIn: false,
        plan: null,
        creditsLeft: null,
        raw: status,
        error: flow.hint || 'Not signed in to Google Flow. Run `npm run login` in flow-mcp.',
      };
    }
    const plan =
      typeof flow.plan === 'string' && flow.plan.trim()
        ? flow.plan.trim()
        : flow.inProject === false
          ? 'Signed in (ready — will open Flow project automatically)'
          : null;
    const creditsLeft =
      typeof flow.credits_remaining === 'number' ? flow.credits_remaining : null;
    return { reachable: true, signedIn: true, plan, creditsLeft, raw: status };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function ensureFlowReadyProject(account: FailoverAccount): Promise<void> {
  const status = await callFlowApi<FlowStatusApiResponse>(
    account,
    'status',
    { detailed: false },
    15_000,
  );
  const flow = status.flow ?? {};
  if (flow.signedIn === false) {
    throw new Error(flow.hint || 'Not signed in to Google Flow. Run `npm run login` in flow-mcp.');
  }
  if (flow.inProject === false) {
    await callFlowApi(account, 'new_project', { title: 'Chalchitra Studio' }, 25_000);
  }
}

interface FlowWaitJobResult {
  finished?: boolean;
  pacing?: string;
  jobs?: FlowJobView[];
  results?: Array<{
    status?: string;
    error?: string;
    files?: string[];
    file?: string;
    path?: string;
    credits?: number;
    model?: string;
  }>;
  files?: string[];
  error?: string;
}

async function waitForFlowJobs(
  account: FailoverAccount,
  jobIds: string[],
  maxPolls = 18,
): Promise<FlowWaitJobResult> {
  for (let i = 0; i < maxPolls; i++) {
    throwIfAborted();
    const res = await callFlowApi<FlowWaitJobResult>(
      account,
      'wait',
      {
        ...(jobIds.length > 0 ? { job_ids: jobIds } : {}),
        timeout_seconds: 40,
      },
      55_000,
    );
    if (res.finished === true) {
      return res;
    }
  }
  throw new Error('Timed out waiting for Google Flow job completion.');
}

function extractFlowFilePaths(
  waitRes: FlowWaitJobResult,
  defaultModel = 'Google Flow',
): {
  files: string[];
  credits: number;
  model: string;
} {
  const files: string[] = [];
  let credits = 0;
  let model = defaultModel;

  for (const job of waitRes.jobs ?? []) {
    if (job.error || job.status === 'failed' || job.status === 'cancelled') {
      throw new Error(job.error || `Google Flow job ${job.status || 'failed'}.`);
    }
    if (Array.isArray(job.files)) {
      files.push(...job.files.filter((f) => typeof f === 'string'));
    }
    if (typeof job.credits === 'number') credits += job.credits;
  }

  if (files.length === 0 && Array.isArray(waitRes.files)) {
    files.push(...waitRes.files.filter((f) => typeof f === 'string'));
  }
  if (files.length === 0) {
    for (const r of waitRes.results ?? []) {
      if (r.error || r.status === 'failed') {
        throw new Error(r.error || 'Google Flow reported job failure.');
      }
      if (Array.isArray(r.files)) files.push(...r.files.filter((f) => typeof f === 'string'));
      if (typeof r.file === 'string') files.push(r.file);
      if (typeof r.path === 'string') files.push(r.path);
      if (typeof r.credits === 'number') credits += r.credits;
      if (typeof r.model === 'string') model = r.model;
    }
  }

  if (files.length === 0) {
    throw new Error(waitRes.error || 'Google Flow finished without returning any media file paths.');
  }
  return { files, credits, model };
}

export async function generateImageOptionsUnified(options: {
  prompt: string;
  aspectRatio: AspectRatio;
  variants: number;
  referenceImagePaths?: string[];
  sceneIndex?: number;
  action: string;
}): Promise<{
  images: Array<{ buffer: Buffer; mimeType: string; ext: string }>;
  account: FailoverAccount;
  model: string;
  credits: number;
  costUsd: number;
}> {
  const count = Math.max(1, Math.min(4, options.variants));
  const { result, account } = await runWithFailover({
    allowedProviders: ['flow_mcp', 'gemini_env'],
    action: options.action,
    model: 'Flow / Gemini Image',
    sceneIndex: options.sceneIndex,
    fn: async (acc) => {
      if (acc.provider === 'flow_mcp') {
        const runFlowImages = async () => {
          updateLiveFailoverModel(
            'Google Flow',
            `${acc.nickname}: Checking Flow session & uploading references...`,
          );
          await ensureFlowReadyProject(acc);
          const uploadedRefs: string[] = [];
          for (const p of (options.referenceImagePaths ?? []).slice(0, 3)) {
            uploadedRefs.push(await uploadToFlow(acc, p));
          }

          const genRes = await callFlowApi<{ output_dir?: string; jobs?: FlowJobView[] }>(
            acc,
            'generate',
            {
              project: 'ChalchitraStudio',
              scenes: [
                {
                  type: 'image',
                  prompt: options.prompt,
                  aspect_ratio: options.aspectRatio,
                  variants: count,
                  retries: 2,
                  ...(uploadedRefs.length > 0 ? { reference_images: uploadedRefs } : {}),
                },
              ],
            },
            30_000,
          );

          updateLiveFailoverModel(
            'Google Flow',
            `${acc.nickname}: Waiting for Flow to render ${count} still(s)...`,
          );
          const jobIds = Array.isArray(genRes.jobs)
            ? genRes.jobs.map((j) => j.id).filter((id): id is string => typeof id === 'string' && id.length > 0)
            : [];
          const waitRes = await waitForFlowJobs(acc, jobIds);
          const { files, credits, model } = extractFlowFilePaths(waitRes, 'Google Flow (Nano Banana)');
          const images: Array<{ buffer: Buffer; mimeType: string; ext: string }> = [];
          for (const remotePath of files.slice(0, count)) {
            const buf = await downloadFlowMedia(acc, remotePath);
            const ext = path.extname(remotePath).replace('.', '').toLowerCase() || 'png';
            const mimeType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
            images.push({ buffer: buf, mimeType, ext });
          }
          return { images, model, credits, costUsd: 0 };
        };

        try {
          return await runFlowImages();
        } catch (err) {
          if (isAbortError(err) || getActiveAbortSignal()?.aborted) throw err;
          const msg = String(err instanceof Error ? err.message : err).toLowerCase();
          if (msg.includes('tile menu did not open')) {
            updateLiveFailoverModel(
              'Google Flow',
              `${acc.nickname}: Flow tile menu glitch — retrying once before cooldown...`,
            );
            return await runFlowImages();
          }
          throw err;
        }
      }

      // Gemini API fallback
      const refs: Array<{ mimeType: string; dataBase64: string }> = [];
      for (const p of (options.referenceImagePaths ?? []).slice(0, 3)) {
        const data = await fs.readFile(p);
        const ext = path.extname(p).toLowerCase();
        refs.push({
          mimeType: ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png',
          dataBase64: data.toString('base64'),
        });
      }
      const images: Array<{ buffer: Buffer; mimeType: string; ext: string }> = [];
      let usedModel = 'gemini-3.1-flash-lite-image';
      for (let i = 0; i < count; i++) {
        updateLiveFailoverModel(
          usedModel,
          `${acc.nickname}: Generating option ${i + 1} of ${count} (${usedModel})...`,
        );
        const res = await generateImageWithGeminiAccount({
          account: acc,
          prompt: options.prompt,
          aspectRatio: options.aspectRatio,
          referenceImages: refs,
        });
        usedModel = res.model;
        images.push({
          buffer: res.imageBuffer,
          mimeType: res.mimeType,
          ext: res.mimeType.includes('jpeg') ? 'jpg' : 'png',
        });
      }
      return {
        images,
        model: usedModel,
        credits: 0,
        costUsd: Number((count * 0.02).toFixed(3)),
      };
    },
  });

  return { ...result, account };
}

export async function generateVideo5sUnified(options: {
  prompt: string;
  aspectRatio: AspectRatio;
  firstFrameAbsPath: string;
  sceneIndex?: number;
  action: string;
}): Promise<{
  videoBuffer: Buffer;
  account: FailoverAccount;
  model: string;
  credits: number;
  costUsd: number;
}> {
  const { result, account } = await runWithFailover({
    allowedProviders: ['flow_mcp', 'gemini_env'],
    action: options.action,
    model: 'Omni 1.2 Flash (5s 360p)',
    sceneIndex: options.sceneIndex,
    fn: async (acc) => {
      if (acc.provider === 'flow_mcp') {
        updateLiveFailoverModel(
          'Omni 1.2 Flash',
          `${acc.nickname}: Checking Flow session & uploading starting frame...`,
        );
        await ensureFlowReadyProject(acc);
        const uploadedFirstFrame = await uploadToFlow(acc, options.firstFrameAbsPath);

        // Always choose the cheapest Flow model that supports 5s starting-image video:
        // Omni 1.2 Flash at 360p (fewest credits) with duration hard-coded to 5s.
        const selectedModel = 'Omni 1.2 Flash';
        const genRes = await callFlowApi<{ output_dir?: string; jobs?: FlowJobView[] }>(
          acc,
          'generate',
          {
            project: 'ChalchitraStudio',
            scenes: [
              {
                type: 'video',
                prompt: options.prompt,
                model: selectedModel,
                aspect_ratio: options.aspectRatio,
                duration: 5,
                resolution: '360p',
                first_frame: uploadedFirstFrame,
                on_screen_text: false,
                max_credits: 25,
                retries: 1,
              },
            ],
          },
          30_000,
        );

        updateLiveFailoverModel(
          selectedModel,
          `${acc.nickname}: Waiting for 5s Flow video render...`,
        );
        const jobIds = Array.isArray(genRes.jobs)
          ? genRes.jobs.map((j) => j.id).filter((id): id is string => typeof id === 'string' && id.length > 0)
          : [];
        const waitRes = await waitForFlowJobs(acc, jobIds, 24);
        const { files, credits, model } = extractFlowFilePaths(waitRes, selectedModel);
        const videoBuffer = await downloadFlowMedia(acc, files[0]);
        return {
          videoBuffer,
          model: model || selectedModel,
          credits: credits || 5,
          costUsd: 0,
        };
      }

      // Gemini API fallback (Omni 1.2 Flash 5s @ 360p)
      updateLiveFailoverModel(
        'gemini-omni-1.2-flash',
        `${acc.nickname}: Generating 5s video via gemini-omni-1.2-flash...`,
      );
      const imgBuf = await fs.readFile(options.firstFrameAbsPath);
      const ext = path.extname(options.firstFrameAbsPath).toLowerCase();
      const mimeType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
      const res = await generateVideo5sWithGeminiAccount({
        account: acc,
        prompt: options.prompt,
        aspectRatio: options.aspectRatio,
        firstFrameBase64: imgBuf.toString('base64'),
        firstFrameMimeType: mimeType,
      });
      return {
        videoBuffer: res.videoBuffer,
        model: res.model,
        credits: 0,
        costUsd: 0.08,
      };
    },
  });

  return { ...result, account };
}
