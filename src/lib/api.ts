import type {
  AppSettings,
  LiveFailoverStatus,
  Project,
  ProjectSummary,
  StyleGuide,
  TextAnalysisModel,
} from '../types.ts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  listProjects: () => requestJson<{ projects: ProjectSummary[] }>('/api/projects'),
  createProject: (name: string) =>
    requestJson<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name }),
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
    }>(`/api/settings/accounts/${accountId}/check`, { method: 'POST' }),

  getStyles: () => requestJson<{ styles: StyleGuide[] }>('/api/styles'),
  saveStyle: (style: StyleGuide) =>
    requestJson<{ styles: StyleGuide[] }>('/api/styles', {
      method: 'POST',
      body: JSON.stringify(style),
    }),
  generateStyle: (description: string) =>
    requestJson<{ style: StyleGuide }>('/api/styles/generate', {
      method: 'POST',
      body: JSON.stringify({ description }),
    }),

  previewVoice: async (voice: string, deliveryStyle: string): Promise<Blob> => {
    const res = await fetch('/api/voice/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voice, deliveryStyle }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || `Voice preview failed (${res.status})`);
    }
    return res.blob();
  },

  searchResearch: (id: string, body: { topic?: string; totalCount?: number }) =>
    requestJson<{ project: Project; method: string }>(`/api/projects/${id}/research/search`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  addResearchUrl: (id: string, url: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/research/add-url`, {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  analyzeResearch: (id: string, model?: TextAnalysisModel) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/research/analyze`, {
      method: 'POST',
      body: JSON.stringify({ model }),
    }),

  generateScript: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/script/generate`, { method: 'POST' }),
  regenerateScene: (id: string, sceneId: string, note?: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/script/scene/${sceneId}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  generateCharacterRef: (id: string, charId: string, variants = 2) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/characters/${charId}/generate`, {
      method: 'POST',
      body: JSON.stringify({ variants }),
    }),

  generateSceneImages: (id: string, sceneId: string, optionCount?: number) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/images/scene/${sceneId}/generate`, {
      method: 'POST',
      body: JSON.stringify({ optionCount }),
    }),
  startImagesBatch: (id: string) =>
    requestJson<{ started: boolean }>(`/api/projects/${id}/images/batch`, { method: 'POST' }),

  generateVideoPrompts: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/video-prompts/generate`, {
      method: 'POST',
    }),

  runPilot: (id: string, sceneId: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/pilot/run`, {
      method: 'POST',
      body: JSON.stringify({ sceneId }),
    }),
  approvePilot: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/pilot/approve`, { method: 'POST' }),

  startVideosBatch: (id: string) =>
    requestJson<{ started: boolean }>(`/api/projects/${id}/videos/batch`, { method: 'POST' }),
  generateSceneVideo: (id: string, sceneId: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/videos/scene/${sceneId}/generate`, {
      method: 'POST',
    }),

  startStitch: (id: string) =>
    requestJson<{ started: boolean }>(`/api/projects/${id}/stitch/run`, { method: 'POST' }),
  restitchFree: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/stitch/restitch`, { method: 'POST' }),

  generatePublishing: (id: string) =>
    requestJson<{ project: Project }>(`/api/projects/${id}/publishing/generate`, {
      method: 'POST',
    }),
  stopJob: (id: string) =>
    requestJson<{ stopping: boolean }>(`/api/projects/${id}/job/stop`, { method: 'POST' }),
};
