import type {
  CostEstimate,
  Project,
  PublishingDetails,
  SetupConfig,
  StepId,
  StepStatus,
  StyleGuide,
} from '../src/types.ts';

export const PRESET_STYLES: StyleGuide[] = [
  {
    id: 'style-doc-realism',
    name: 'Documentary Realism',
    summary: 'Naturalistic 35mm cinema photography with grounded textures and dramatic window light.',
    palette: 'Deep charcoal, warm tungsten amber, muted slate blues, natural skin tones',
    lighting: 'Directional practical lighting, soft window key light, subtle atmospheric haze',
    framing: '35mm medium shots, shallow depth of field, handheld eye-level intimacy',
    texture: 'Fine film grain, authentic surface wear, tactile fabric and architecture',
    mood: 'Investigative, grounded, authoritative',
    promptSuffix:
      'Documentary realism photography, 35mm lens, natural directional window lighting, muted editorial color grading, authentic film grain, crisp focus.',
    previewImageUrl: '/src/assets/images/style_doc_realism_1797398086451.jpg',
  },
  {
    id: 'style-2d-explainer',
    name: '2D Flat Explainer',
    summary: 'Clean geometric editorial vector art with bold silhouettes and crisp visual hierarchy.',
    palette: 'Warm ivory canvas, deep navy ink, terracotta orange, teal accents',
    lighting: 'Clean flat directional shading with soft cast shadows, high clarity',
    framing: 'Centered graphic composition, clear focal silhouette, uncluttered negative space',
    texture: 'Subtle paper grain over crisp matte vector shapes',
    mood: 'Smart, approachable, crystal clear',
    promptSuffix:
      'Editorial 2D flat vector illustration, clean geometric shapes, warm ivory and deep navy palette with amber accents, subtle paper texture, crisp composition.',
    previewImageUrl: '/src/assets/images/style_flat_explainer_1797398086621.jpg',
  },
  {
    id: 'style-watercolor',
    name: 'Watercolor Storybook',
    summary: 'Hand-painted ink and translucent watercolor wash on textured cotton paper.',
    palette: 'Soft ochre, sage green, dusty indigo, warm sepia ink lines',
    lighting: 'Luminous paper highlights, gentle sunlit washes, soft bleeding edges',
    framing: 'Storybook wide framing, expressive character posture, organic depth',
    texture: 'Cold-press watercolor paper tooth, delicate fountain-pen linework, pigment blooms',
    mood: 'Whimsical, reflective, timeless',
    promptSuffix:
      'Hand-painted watercolor storybook illustration with delicate sepia ink linework, cold-press cotton paper texture, soft sunlit washes, expressive atmosphere.',
    previewImageUrl: '/src/assets/images/style_watercolor_storybook_1797398087584.jpg',
  },
  {
    id: 'style-cinematic-3d',
    name: 'Cinematic 3D',
    summary: 'Stylized high-craft 3D animation with volumetric lighting and tactile miniature materials.',
    palette: 'Rich teal shadows, golden rim light, warm tactile studio tones',
    lighting: 'Volumetric god-rays, soft global illumination, crisp rim highlights',
    framing: 'Anamorphic cinematic framing, subtle tilt-shift depth, dynamic camera angles',
    texture: 'Sculpted matte clay, brushed metal, woven textiles with subsurface scattering',
    mood: 'Immersive, epic, emotionally resonant',
    promptSuffix:
      'High-craft stylized 3D cinematic still, volumetric global illumination, subtle anamorphic bokeh, tactile sculpted materials, rich teal and amber lighting.',
    previewImageUrl: '/src/assets/images/style_cinematic_3d_1797398087452.jpg',
  },
  {
    id: 'style-retro-comic',
    name: 'Retro Comic',
    summary: 'Mid-century halftone comic art with expressive ink shadows and bold storytelling angles.',
    palette: 'Aged newsprint cream, cobalt blue, crimson red, mustard yellow, India ink black',
    lighting: 'Hard graphic noir shadows, bold rim highlights, dramatic contrast',
    framing: 'Dynamic comic panel perspective, strong foreground-background separation',
    texture: 'Subtle Ben-Day halftone dots, brush-pen line weight variation, vintage print ink',
    mood: 'Punchy, nostalgic, high energy',
    promptSuffix:
      'Mid-century retro comic book illustration, expressive India ink linework, subtle Ben-Day halftone print texture, aged newsprint tones, bold cobalt and crimson accents.',
    previewImageUrl: '/src/assets/images/style_retro_comic_1797398087779.jpg',
  },
];

export function initialStepStatuses(): Record<StepId, StepStatus> {
  return {
    1: 'active',
    2: 'not_started',
    3: 'not_started',
    4: 'not_started',
    5: 'not_started',
    6: 'not_started',
    7: 'not_started',
    8: 'not_started',
    9: 'not_started',
    10: 'not_started',
  };
}

export function createDefaultSetup(): SetupConfig {
  return {
    aspectRatio: '16:9',
    targetLengthSec: 60,
    topic: '',
    topicAngle: '',
    voice: 'Kore',
    deliveryStyle: 'Warm, clear, conversational documentary pacing',
  };
}

export function createDefaultPublishing(): PublishingDetails {
  return {
    titleOptions: [],
    selectedTitle: '',
    description: '',
    thumbnailHistory: [],
    skipped: false,
  };
}

export function createEmptyProject(id: string, name: string, nowIso: string): Project {
  return {
    id,
    name,
    createdAt: nowIso,
    updatedAt: nowIso,
    activeStep: 1,
    stepStatuses: initialStepStatuses(),
    setup: createDefaultSetup(),
    styleGuide: { ...PRESET_STYLES[0] },
    researchSources: [],
    researchBrief: null,
    videoTitle: '',
    openingHook: '',
    narrativeArc: '',
    chapters: [],
    scenes: [],
    characters: [],
    imageOptionCount: 2,
    pilot: { approved: false },
    publishing: createDefaultPublishing(),
    spendLedger: [],
    job: {
      running: false,
      stopRequested: false,
      totalUnits: 0,
      completedUnits: 0,
    },
  };
}

export function estimatePipelineCost(
  targetLengthSec: number,
  imageOptionCount: number,
): {
  sceneCount: number;
  research: CostEstimate;
  script: CostEstimate;
  images: CostEstimate;
  videos: CostEstimate;
  voiceAndPublish: CostEstimate;
  totalEstimatedUsd: number;
  totalFlowCredits: number;
} {
  const sceneCount = Math.max(1, Math.ceil(targetLengthSec / 5));
  const imageCount = sceneCount * Math.max(1, Math.min(4, imageOptionCount));
  // In Flow, stills are 0 Flow credits; Omni 1.2 Flash 360p 5s video is ~10 Flow credits/clip.
  const videoCreditsPerClip = 10;
  const totalFlowCredits = sceneCount * videoCreditsPerClip;

  const researchUsd = 0.02;
  const scriptUsd = Number((0.02 + sceneCount * 0.001).toFixed(2));
  const imagesUsd = 0; // 0 credits in Flow (or ~$0.02/img if Gemini API fallback)
  const videosUsd = Number((sceneCount * 0.08).toFixed(2)); // API-equivalent reference if fallback is used
  const voiceUsd = Number((sceneCount * 0.005 + 0.03).toFixed(2));

  return {
    sceneCount,
    research: {
      tier: 'Low',
      credits: 0,
      estimatedUsd: researchUsd,
      breakdown: 'YouTube lookup + transcript analysis (Gemini 4 Hydrogen)',
    },
    script: {
      tier: 'Low',
      credits: 0,
      estimatedUsd: scriptUsd,
      breakdown: `${sceneCount} scenes + video motion prompts`,
    },
    images: {
      tier: 'Free',
      credits: 0,
      estimatedUsd: imagesUsd,
      breakdown: `${imageCount} stills (${sceneCount} × ${imageOptionCount} options) · 0 credits via Flow`,
    },
    videos: {
      tier: sceneCount > 36 ? 'High' : sceneCount > 12 ? 'Medium' : 'Low',
      credits: totalFlowCredits,
      estimatedUsd: videosUsd,
      breakdown: `${sceneCount} × 5s clips (~${videoCreditsPerClip} Flow credits each on cheapest model)`,
    },
    voiceAndPublish: {
      tier: 'Low',
      credits: 0,
      estimatedUsd: voiceUsd,
      breakdown: `${sceneCount} TTS segments (Gemini 3.8 Flash-Lite TTS) + local FFmpeg stitch (Free)`,
    },
    totalEstimatedUsd: Number((researchUsd + scriptUsd + imagesUsd + voiceUsd).toFixed(2)),
    totalFlowCredits,
  };
}
