import type {
  AppSettings,
  LiveFailoverStatus,
  Project,
  ProjectSummary,
  StyleGuide,
  TextAnalysisModel,
} from '../types.ts';
import { startTrackedRequest } from './requestManager.ts';

interface TrackableRequestInit extends RequestInit {
  trackLabel?: string;
}

function makeStoppedError(): Error {
  const err = new Error('Stopped by user.');
  err.name = 'AbortError';
  return err;
}

async function requestJson<T>(url: string, init?: TrackableRequestInit): Promise<T> {
  const { trackLabel, signal: externalSignal, ...fetchInit } = init ?? {};
  const tracked = trackLabel ? startTrackedRequest(trackLabel, externalSignal ?? undefined) : null;
  const signal = tracked ? tracked.controller.signal : externalSignal;

  try {
    const res = await fetch(url, {
      ...fetchInit,
      signal,
      headers: {
        'content-type': 'application/json',
        ...(fetchInit.headers ?? {}),
      },
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; aborted?: boolean } & T;
    if (res.status === 499 || data.aborted) {
      throw makeStoppedError();
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw makeStoppedError();
    }
    throw err;
  } finally {
    tracked?.cleanup();
  }
}

export const api = {
  listProjects: () => requestJson<{ projects: ProjectSummary[] }>('/api/projects'),
  createProject: (name: string) =>
    requestJson<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name }),
      trackLabel: 'Creating project...',
    }),
  getProject: (id: string) => requestJson<{ project: Project }>(`/api/projects/${id}`),
  updateProject: (id: string, patch: Partial<Project>) =>
    requestJson<{ project: Project }>(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),

  getSettings: () => requestJson<{ settings: AppSettings }>('/api/settings'),
  saveSettings: (settings: Partial<AppSettings>) =>
    requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  getLiveFailover: () => requestJson<{ live: LiveFailoverStatus }>('/api/failover/live'),
  clearAllCooldowns: () =>
    requestJson<{ settings: AppSettings }>('/api/settings/clear-all-cooldowns', {
      method: 'POST',
    }),
  clearAccountCooldown: (accountId: string) =>
    requestJson<{ settings: AppSettings }>(`/api/settings/accounts/${accountId}/clear-cooldown`, {
      method: 'POST',
    }),
  checkAccount: (accountId: string) =>
    requestJson<{
      status: { reachable: boolean; signedIn?: boolean; plan?: string | null; creditsLeft?: number | null; error?: string };
      settings?: AppSettings;
    }>(`/api/settings/accounts/${accountId}/check`, {
      method: 'POST',
      trackLabel: 'Testing account connection...',
    }),

  getStyles: () => requestJson<{ styles: StyleGuide[] }>('/api/styles'),
  saveStyle: (style: StyleGuide) =>
    requestJson<{ styles: StyleGuide[] }>('/api/styles', {
      method: 'POST',
      body: JSON.stringify(style),
    }),
  generateStyle: (description: string, model?: TextAnalysisModel) =>
    requestJson<{ style: StyleGuide }>('/api/styles/generate', {
      method: 'POST',
      body: JSON.stringify({ description, model }),
      trackLabel: 'Building visual style guide...',
    }),

  previewVoice: async (voice: string, deliveryStyle: string): Promise<Blob> => {
    const tracked = startTrackedRequest('Generating voice preview...');
    try {
      const res = await fetch('/api/voice/preview', {
        method: 'POST',
        signal: tracked.controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voice, deliveryStyle }),
      });
      if (res.status === 499) {
        throw makeStoppedError();
      }
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Voice preview failed (${res.status})`);
      }
      return await res.blob();
    } catch (err) {
      if (tracked.controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw makeStoppedError();
      }
      throw err;
    } finally {
      tracked.cleanup();
    }
  },

  searchResearch: (
    id: string,
    body: { topic?: string; totalCount?: number; model?: TextAnalysisModel },
  ) =>
    requestJson<{ project: Project; method: string }>(`/api/projects/${id}/research/search`, {
      method: 'POST',
      body: JSON.stringify(body),
      trackLabel: 'Searching viral YouTube videos...',
    }),
  addResearchUrl: (id: string, url: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/research/add-url`, {
      method: 'POST',
      body: JSON.stringify({ url }),
      trackLabel: 'Fetching YouTube transcript...',
    }),
  analyzeResearch: (id: string, model?: TextAnalysisModel) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/research/analyze`, {
      method: 'POST',
      body: JSON.stringify({ model }),
      trackLabel: 'Analyzing video transcripts...',
    }),

  generateScript: (id: string, model?: TextAnalysisModel) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/script/generate`, {
      method: 'POST',
      body: JSON.stringify({ model }),
      trackLabel: 'Generating script & storyboard...',
    }),
  regenerateScene: (id: string, sceneId: string, note?: string, model?: TextAnalysisModel) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/script/scene/${sceneId}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ note, model }),
      trackLabel: 'Regenerating scene...',
    }),

  generateCharacterRef: (id: string, charId: string, variants = 2) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/characters/${charId}/generate`, {
      method: 'POST',
      body: JSON.stringify({ variants }),
      trackLabel: 'Generating character reference...',
    }),

  generateSceneImages: (id: string, sceneId: string, optionCount?: number) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/images/scene/${sceneId}/generate`, {
      method: 'POST',
      body: JSON.stringify({ optionCount }),
      trackLabel: 'Generating scene image options...',
    }),
  startImagesBatch: (id: string) =>
    requestJson<{ started: boolean }>(`/api/projects/${id}/images/batch`, { method: 'POST' }),

  generateVideoPrompts: (id: string, model?: TextAnalysisModel) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/video-prompts/generate`, {
      method: 'POST',
      body: JSON.stringify({ model }),
      trackLabel: 'Generating 5s motion prompts...',
    }),

  runPilot: (id: string, sceneId: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/pilot/run`, {
      method: 'POST',
      body: JSON.stringify({ sceneId }),
      trackLabel: 'Rendering 5s pilot clip & voiceover...',
    }),
  approvePilot: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/pilot/approve`, { method: 'POST' }),

  startVideosBatch: (id: string) =>
    requestJson<{ started: boolean }>(`/api/projects/${id}/videos/batch`, { method: 'POST' }),
  generateSceneVideo: (id: string, sceneId: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/videos/scene/${sceneId}/generate`, {
      method: 'POST',
      trackLabel: 'Rendering 5s scene video clip...',
    }),

  startStitch: (id: string) =>
    requestJson<{ started: boolean }>(`/api/projects/${id}/stitch/run`, { method: 'POST' }),
  restitchFree: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/stitch/restitch`, {
      method: 'POST',
      trackLabel: 'Syncing & stitching MP4...',
    }),

  generatePublishing: (id: string, model?: TextAnalysisModel) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/publishing/generate`, {
      method: 'POST',
      body: JSON.stringify({ model }),
      trackLabel: 'Generating publishing kit & thumbnail...',
    }),
  stopJob: (id: string) =>
    requestJson<{ stopping: boolean }>(`/api/projects/${id}/job/stop`, { method: 'POST' }),
};
