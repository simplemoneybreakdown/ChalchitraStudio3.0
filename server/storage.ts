import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ActivityLogEntry,
  AppSettings,
  FailoverAccount,
  Project,
  ProjectSummary,
  StyleGuide,
} from '../src/types.ts';
import { createEmptyProject, PRESET_STYLES } from './presets.ts';

export const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const PROJECTS_DIR = path.join(DATA_ROOT, 'projects');
export const CACHE_DIR = path.join(DATA_ROOT, 'cache');
export const VOICE_CACHE_DIR = path.join(CACHE_DIR, 'voices');
export const SETTINGS_FILE = path.join(DATA_ROOT, 'settings.json');
export const STYLES_FILE = path.join(DATA_ROOT, 'styles.json');

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function assertSafeId(id: string, label = 'id'): string {
  if (!SAFE_ID_RE.test(id)) {
    throw new Error(`Invalid ${label}`);
  }
  return id;
}

export function resolveInside(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Path escapes allowed directory');
  }
  return resolvedTarget;
}

export function projectDir(projectId: string): string {
  return resolveInside(PROJECTS_DIR, assertSafeId(projectId, 'projectId'));
}

export function projectMediaDir(projectId: string): string {
  return resolveInside(projectDir(projectId), 'media');
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function splitMultiKeys(raw: string): string[] {
  return raw
    .split(/[,\s;]+/)
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter((s) => Boolean(s) && s !== 'MY_GEMINI_API_KEY');
}

function looksLikeGeminiKeyToken(token: string): boolean {
  return /^AIza[0-9A-Za-z_-]{20,}$/.test(token) || /^AQ\.[A-Za-z0-9._-]{25,}$/.test(token);
}

export function detectGeminiEnvKeyNames(extraAccountEnvNames: string[] = []): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const addName = (n: string) => {
    if (!seen.has(n)) {
      seen.add(n);
      names.push(n);
    }
  };

  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    addName('GEMINI_API_KEY');
  }

  const envEntries = Object.entries(process.env).sort(([a], [b]) => a.localeCompare(b));
  for (const [key, val] of envEntries) {
    if (!val || !val.trim() || val.trim() === 'MY_GEMINI_API_KEY') continue;
    if (key === 'GEMINI_API_KEY' || key === 'YOUTUBE_API_KEY' || key === 'GOOGLE_RUNTIME') continue;
    if (
      /YOUTUBE|MAPS|FIREBASE|OAUTH|CLIENT_SECRET|APP_URL|CONTROL_PLANE|CSP_HEADER|BUNDLE|CERT|PROXY|CLOUD_RUN|NPM_|NODE_|PLAYWRIGHT|NG_ALLOWED|NGINX|CNB_|K_/i.test(
        key,
      )
    ) {
      continue;
    }

    const tokens = splitMultiKeys(val);
    const hasKeyToken = tokens.some(looksLikeGeminiKeyToken);
    const hasKeyVarName = /(?:GEMINI|AISTUDIO).*KEY|^(?:GEMINI|GOOGLE_API)_KEY/i.test(key);
    if (!hasKeyToken && !hasKeyVarName) continue;

    if (/KEYS/i.test(key) || tokens.length > 1) {
      tokens.forEach((_, idx) => addName(`${key}[${idx}]`));
    } else {
      addName(key);
    }
  }

  for (const customName of extraAccountEnvNames) {
    if (customName && resolveEnvGeminiKey(customName)) {
      addName(customName);
    }
  }

  return names;
}

export function resolveEnvGeminiKey(envKeyName?: string): string | undefined {
  if (!envKeyName || envKeyName === 'GEMINI_API_KEY') {
    const k = process.env.GEMINI_API_KEY;
    return k && k !== 'MY_GEMINI_API_KEY' ? k.trim().replace(/^['"]|['"]$/g, '') : undefined;
  }
  const match = envKeyName.match(/^([A-Za-z0-9_]+)\[(\d+)\]$/);
  if (match) {
    const raw = process.env[match[1]] ?? '';
    const list = splitMultiKeys(raw);
    return list[Number(match[2])];
  }
  const direct = process.env[envKeyName];
  if (!direct || direct === 'MY_GEMINI_API_KEY') return undefined;
  const tokens = splitMultiKeys(direct);
  return tokens[0];
}

function buildDefaultAccounts(): FailoverAccount[] {
  const accounts: FailoverAccount[] = [];
  const defaultFlowUrl = process.env.FLOW_MCP_URL || 'http://127.0.0.1:8787';
  const defaultFlowHome = process.env.FLOW_MCP_HOME || '';
  accounts.push({
    id: 'acc-flow-1',
    nickname: 'Flow Local Primary (Chrome 1)',
    provider: 'flow_mcp',
    enabled: true,
    priority: 1,
    flowUrl: defaultFlowUrl,
    flowHome: defaultFlowHome,
  });

  const envKeys = detectGeminiEnvKeyNames();
  envKeys.forEach((keyName, idx) => {
    accounts.push({
      id: `acc-gemini-${idx + 1}`,
      nickname: idx === 0 ? 'Gemini Secrets Primary' : keyName,
      provider: 'gemini_env',
      enabled: true,
      priority: accounts.length + 1,
      envKeyName: keyName,
    });
  });

  return accounts;
}

export async function ensureDataDirs(): Promise<void> {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
  await fs.mkdir(VOICE_CACHE_DIR, { recursive: true });
}

export async function loadSettings(): Promise<AppSettings> {
  await ensureDataDirs();
  const saved = await readJsonOrNull<AppSettings>(SETTINGS_FILE);
  const configuredEnvNames = (saved?.accounts ?? [])
    .filter((a) => a.provider === 'gemini_env' && a.envKeyName)
    .map((a) => a.envKeyName as string);
  const detectedKeys = detectGeminiEnvKeyNames(configuredEnvNames);
  const ytConfigured = Boolean(process.env.YOUTUBE_API_KEY);

  if (!saved) {
    const initial: AppSettings = {
      accounts: buildDefaultAccounts(),
      activityLog: [],
      youtubeKeyConfigured: ytConfigured,
      geminiKeysDetected: detectedKeys,
    };
    await atomicWriteJson(SETTINGS_FILE, initial);
    return initial;
  }

  // Ensure any newly detected Gemini env keys are registered if missing
  const existingEnvNames = new Set(
    saved.accounts.filter((a) => a.provider === 'gemini_env').map((a) => a.envKeyName),
  );
  let changed = false;
  for (const keyName of detectedKeys) {
    if (!existingEnvNames.has(keyName)) {
      saved.accounts.push({
        id: `acc-gemini-${randomUUID().slice(0, 6)}`,
        nickname: keyName === 'GEMINI_API_KEY' ? 'Gemini Secrets Primary' : keyName,
        provider: 'gemini_env',
        enabled: true,
        priority: saved.accounts.length + 1,
        envKeyName: keyName,
      });
      changed = true;
    }
  }
  saved.youtubeKeyConfigured = ytConfigured;
  saved.geminiKeysDetected = detectedKeys;
  if (changed) {
    await atomicWriteJson(SETTINGS_FILE, saved);
  }
  return saved;
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  await ensureDataDirs();
  const configuredEnvNames = settings.accounts
    .filter((a) => a.provider === 'gemini_env' && a.envKeyName)
    .map((a) => a.envKeyName as string);
  const normalized: AppSettings = {
    ...settings,
    accounts: [...settings.accounts]
      .sort((a, b) => a.priority - b.priority)
      .map((acc, index) => ({ ...acc, priority: index + 1 })),
    activityLog: settings.activityLog.slice(0, 150),
    youtubeKeyConfigured: Boolean(process.env.YOUTUBE_API_KEY),
    geminiKeysDetected: detectGeminiEnvKeyNames(configuredEnvNames),
  };
  await atomicWriteJson(SETTINGS_FILE, normalized);
  return normalized;
}

export function sanitizeSettingsForClient(settings: AppSettings): AppSettings {
  return {
    ...settings,
    accounts: settings.accounts.map((acc) => ({
      ...acc,
      flowToken: acc.flowToken ? '••••••••' : '',
    })),
  };
}

export async function appendActivityLog(entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>): Promise<void> {
  const settings = await loadSettings();
  const fullEntry: ActivityLogEntry = {
    ...entry,
    id: randomUUID(),
    timestamp: new Date().toISOString(),
  };
  settings.activityLog = [fullEntry, ...settings.activityLog].slice(0, 150);
  await saveSettings(settings);
}

export async function loadSavedStyles(): Promise<StyleGuide[]> {
  await ensureDataDirs();
  const saved = await readJsonOrNull<StyleGuide[]>(STYLES_FILE);
  if (!saved || saved.length === 0) {
    await atomicWriteJson(STYLES_FILE, PRESET_STYLES);
    return PRESET_STYLES;
  }
  return saved;
}

export async function saveCustomStyle(style: StyleGuide): Promise<StyleGuide[]> {
  const current = await loadSavedStyles();
  const existingIdx = current.findIndex((s) => s.id === style.id);
  const next = [...current];
  if (existingIdx >= 0) {
    next[existingIdx] = style;
  } else {
    next.push({ ...style, isCustom: true });
  }
  await atomicWriteJson(STYLES_FILE, next);
  return next;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  await ensureDataDirs();
  const entries = await fs.readdir(PROJECTS_DIR, { withFileTypes: true });
  const summaries: ProjectSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const p = await loadProject(entry.name);
    if (!p) continue;
    const totalCredits = p.spendLedger.reduce((acc, s) => acc + s.credits, 0);
    const totalCostUsd = Number(p.spendLedger.reduce((acc, s) => acc + s.costUsd, 0).toFixed(4));
    summaries.push({
      id: p.id,
      name: p.name,
      topic: p.setup.topic,
      aspectRatio: p.setup.aspectRatio,
      targetLengthSec: p.setup.targetLengthSec,
      sceneCount: p.scenes.length || Math.ceil(p.setup.targetLengthSec / 5),
      totalCredits,
      totalCostUsd,
      activeStep: p.activeStep,
      updatedAt: p.updatedAt,
    });
  }

  if (summaries.length === 0) {
    const starter = await createProject('First Video Project');
    return [
      {
        id: starter.id,
        name: starter.name,
        topic: starter.setup.topic,
        aspectRatio: starter.setup.aspectRatio,
        targetLengthSec: starter.setup.targetLengthSec,
        sceneCount: Math.ceil(starter.setup.targetLengthSec / 5),
        totalCredits: 0,
        totalCostUsd: 0,
        activeStep: starter.activeStep,
        updatedAt: starter.updatedAt,
      },
    ];
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadProject(projectId: string): Promise<Project | null> {
  try {
    const file = resolveInside(projectDir(projectId), 'project.json');
    return await readJsonOrNull<Project>(file);
  } catch {
    return null;
  }
}

export async function saveProject(project: Project): Promise<Project> {
  const updated: Project = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  const dir = projectDir(updated.id);
  await fs.mkdir(projectMediaDir(updated.id), { recursive: true });
  await atomicWriteJson(resolveInside(dir, 'project.json'), updated);
  return updated;
}

export async function createProject(name: string): Promise<Project> {
  const id = `proj-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const project = createEmptyProject(id, name.trim() || 'Untitled Video', now);
  return saveProject(project);
}

export async function deleteProject(projectId: string): Promise<void> {
  const dir = projectDir(projectId);
  await fs.rm(dir, { recursive: true, force: true });
}

export async function writeProjectMedia(
  projectId: string,
  subdir: string,
  filename: string,
  buffer: Buffer,
): Promise<{ absPath: string; url: string }> {
  const safeSubdir = subdir.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const mediaRoot = projectMediaDir(projectId);
  const targetDir = resolveInside(mediaRoot, safeSubdir);
  await fs.mkdir(targetDir, { recursive: true });
  const absPath = resolveInside(targetDir, safeName);
  await fs.writeFile(absPath, buffer);
  const url = `/api/media/${assertSafeId(projectId, 'projectId')}/${safeSubdir}/${safeName}`;
  return { absPath, url };
}
