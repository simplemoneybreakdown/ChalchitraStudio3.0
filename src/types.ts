export type AspectRatio = '16:9' | '9:16';

export type GeminiVoice = 'Kore' | 'Fenrir' | 'Puck' | 'Charon' | 'Zephyr';

export const GEMINI_VOICES: ReadonlyArray<{
  id: GeminiVoice;
  label: string;
  character: string;
  defaultDelivery: string;
}> = [
  {
    id: 'Kore',
    label: 'Kore — Warm & Clear',
    character: 'Balanced, articulate explainer voice with natural warmth',
    defaultDelivery: 'Warm, clear, conversational documentary pacing',
  },
  {
    id: 'Charon',
    label: 'Charon — Deep Documentary',
    character: 'Grounded, resonant baritone suited for cinematic storytelling',
    defaultDelivery: 'Deep, measured documentary narrator with subtle gravitas',
  },
  {
    id: 'Puck',
    label: 'Puck — Energetic Explainer',
    character: 'Upbeat, crisp cadence ideal for fast-paced hooks and shorts',
    defaultDelivery: 'Energetic, engaging, brisk YouTube presenter pacing',
  },
  {
    id: 'Fenrir',
    label: 'Fenrir — Calm Authority',
    character: 'Steady, confident voice for analytical breakdowns and tech',
    defaultDelivery: 'Calm, authoritative, deliberate analytical tone',
  },
  {
    id: 'Zephyr',
    label: 'Zephyr — Crisp Modern',
    character: 'Bright, clean studio voice with contemporary clarity',
    defaultDelivery: 'Crisp, modern, effortless studio storytelling pace',
  },
];

export type StepId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type StepStatus = 'not_started' | 'active' | 'complete' | 'outdated';

export interface SetupConfig {
  aspectRatio: AspectRatio;
  targetLengthSec: number; // 30..900
  topic: string;
  topicAngle: string;
  voice: GeminiVoice;
  deliveryStyle: string;
}

export interface StyleGuide {
  id: string;
  name: string;
  summary: string;
  palette: string;
  lighting: string;
  framing: string;
  texture: string;
  mood: string;
  promptSuffix: string;
  previewImageUrl?: string;
  isCustom?: boolean;
}

export interface YouTubeSource {
  id: string;
  videoId?: string;
  title: string;
  channel: string;
  url: string;
  bucket: 'all_time' | 'recent' | 'manual';
  viewCount?: number;
  publishedAt?: string;
  transcript?: string;
  transcriptStatus: 'pending' | 'ready' | 'missing' | 'manual';
  included: boolean;
}

export interface ResearchBrief {
  hookPatterns: string[];
  structureAndPacing: string;
  typicalLength: string;
  keyPointsCovered: string[];
  contentGapsAndAngles: string[];
  tone: string;
  recommendedAngle: string;
  summary: string;
  approved: boolean;
}

export interface AssetVersion {
  id: string;
  url: string;
  localPath?: string;
  prompt?: string;
  accountId?: string;
  accountName?: string;
  model?: string;
  credits?: number;
  costUsd?: number;
  createdAt: string;
}

export interface CharacterEntry {
  id: string;
  name: string;
  role: 'character' | 'prop' | 'setting';
  description: string;
  options: AssetVersion[];
  selectedImageId?: string;
  history: AssetVersion[];
  approved: boolean;
}

export interface Chapter {
  id: string;
  title: string;
  summary: string;
}

export interface SceneOutdatedFlags {
  image?: boolean;
  videoPrompt?: boolean;
  video?: boolean;
  audio?: boolean;
}

export interface Scene {
  id: string;
  index: number; // 1-based display order
  chapterId: string;
  title: string;
  durationSec: number; // <= 5
  narration: string;
  storyboard: string;
  characterIds: string[];
  imagePrompt: string;
  imageOptions: AssetVersion[];
  selectedImageId?: string;
  imageHistory: AssetVersion[];
  videoPrompt: string;
  videoClip?: AssetVersion;
  videoHistory: AssetVersion[];
  audioClip?: AssetVersion;
  audioDurationSec?: number;
  audioHistory: AssetVersion[];
  syncedClipUrl?: string;
  status: 'pending' | 'generating' | 'ready' | 'failed';
  error?: string;
  outdatedFlags: SceneOutdatedFlags;
}

export interface PilotState {
  sceneId?: string;
  videoClip?: AssetVersion;
  audioClip?: AssetVersion;
  syncedClipUrl?: string;
  approved: boolean;
  approvedAt?: string;
}

export interface PublishingDetails {
  titleOptions: string[];
  selectedTitle: string;
  description: string;
  thumbnail?: AssetVersion;
  thumbnailHistory: AssetVersion[];
  skipped: boolean;
  outdated?: boolean;
}

export interface SpendEntry {
  id: string;
  step: StepId;
  action: string;
  accountId: string;
  accountName: string;
  model: string;
  units: number;
  credits: number;
  costUsd: number;
  sceneIndex?: number;
  createdAt: string;
}

export interface BackgroundJobState {
  running: boolean;
  stopRequested: boolean;
  taskType?: 'scene_images' | 'full_video' | 'narration_stitch' | 'pilot' | 'research' | 'character_refs';
  totalUnits: number;
  completedUnits: number;
  currentLabel?: string;
  lastError?: string;
  pausedReason?: string;
}

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  activeStep: StepId;
  stepStatuses: Record<StepId, StepStatus>;
  setup: SetupConfig;
  styleGuide: StyleGuide;
  researchSources: YouTubeSource[];
  researchBrief: ResearchBrief | null;
  videoTitle: string;
  openingHook: string;
  narrativeArc: string;
  chapters: Chapter[];
  scenes: Scene[];
  characters: CharacterEntry[];
  charactersSkipped?: boolean;
  imageOptionCount: number; // 1..4, default 2
  pilot: PilotState;
  finalVideoUrl?: string;
  finalVideoUpdatedAt?: string;
  publishing: PublishingDetails;
  spendLedger: SpendEntry[];
  job: BackgroundJobState;
}

export interface ProjectSummary {
  id: string;
  name: string;
  topic: string;
  aspectRatio: AspectRatio;
  targetLengthSec: number;
  sceneCount: number;
  totalCredits: number;
  totalCostUsd: number;
  activeStep: StepId;
  updatedAt: string;
}

export interface FailoverAccount {
  id: string;
  nickname: string;
  provider: 'flow_mcp' | 'gemini_env';
  enabled: boolean;
  priority: number;
  flowUrl?: string;
  flowHome?: string;
  flowToken?: string;
  envKeyName?: string; // e.g., GEMINI_API_KEY or GEMINI_API_KEY_2 (never raw secrets in UI)
  cooldownUntil?: string;
  cooldownReason?: 'rate_limit' | 'credits_exhausted' | 'error';
  lastError?: string;
  lastCheckedAt?: string;
  lastCredits?: number | null;
  lastPlan?: string | null;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  accountId: string;
  accountName: string;
  provider: 'flow_mcp' | 'gemini_env';
  action: string;
  sceneIndex?: number;
  status: 'ok' | 'failover' | 'cooldown' | 'paused';
  message: string;
}

export interface AppSettings {
  accounts: FailoverAccount[];
  activityLog: ActivityLogEntry[];
  youtubeKeyConfigured: boolean;
  geminiKeysDetected: string[];
}

export interface CostEstimate {
  tier: 'Free' | 'Low' | 'Medium' | 'High';
  credits: number;
  estimatedUsd: number;
  breakdown: string;
}

export interface ImpactPreview {
  affectedSteps: StepId[];
  affectedSceneIds: string[];
  alreadyGeneratedSummary: string;
  alreadySpentCredits: number;
  alreadySpentUsd: number;
  regenerateEstimate: CostEstimate;
}

export type TextAnalysisModel = 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen';

export interface LiveFailoverAttempt {
  accountName: string;
  provider: 'flow_mcp' | 'gemini_env';
  model?: string;
  status: 'trying' | 'succeeded' | 'failed';
  message: string;
  timestamp: string;
}

export interface LiveFailoverStatus {
  active: boolean;
  action: string;
  startedAt?: string;
  currentAccount?: string;
  currentModel?: string;
  candidateIndex?: number;
  candidateTotal?: number;
  attempts: LiveFailoverAttempt[];
  finalMessage?: string;
}

