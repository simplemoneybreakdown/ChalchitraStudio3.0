import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type { AspectRatio, FailoverAccount, GeminiVoice } from '../src/types.ts';
import { combineSignals, getActiveAbortSignal, isAbortError, throwIfAborted } from './abortContext.ts';
import { runWithFailover, updateLiveFailoverModel } from './failover.ts';
import { resolveEnvGeminiKey, VOICE_CACHE_DIR } from './storage.ts';

function getKeyFromAccount(account: FailoverAccount): string {
  const key = resolveEnvGeminiKey(account.envKeyName);
  if (!key) {
    throw new Error(
      `Environment variable ${account.envKeyName || 'GEMINI_API_KEY'} is not configured on the server.`,
    );
  }
  return key;
}

export async function testGeminiEnvAccount(account: FailoverAccount): Promise<{
  reachable: boolean;
  signedIn: boolean;
  plan: string;
  creditsLeft: null;
  error?: string;
}> {
  const key = resolveEnvGeminiKey(account.envKeyName);
  if (!key) {
    return {
      reachable: false,
      signedIn: false,
      plan: 'Gemini API (Env Key)',
      creditsLeft: null,
      error: `Environment variable ${account.envKeyName || 'GEMINI_API_KEY'} is not set on the server.`,
    };
  }
  try {
    const signal = getActiveAbortSignal();
    throwIfAborted(signal);
    const ai = createGeminiClient(key, 15_000);
    await ai.interactions.create(
      {
        model: 'gemini-3.5-flash-lite',
        input: 'Reply with OK.',
        store: false,
      },
      signal ? { signal } : undefined,
    );
    return {
      reachable: true,
      signedIn: true,
      plan: 'Gemini API (Verified)',
      creditsLeft: null,
    };
  } catch (err) {
    if (getActiveAbortSignal()?.aborted || isAbortError(err)) throw err;
    return {
      reachable: false,
      signedIn: false,
      plan: 'Gemini API (Env Key)',
      creditsLeft: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function createGeminiClient(apiKey: string, timeoutMs = 22_000): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function shouldFallbackToLiteModel(err: unknown): boolean {
  if (getActiveAbortSignal()?.aborted || isAbortError(err)) return false;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('high demand') ||
    msg.includes('overload') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('timeout') ||
    msg.includes('abort')
  );
}

export function createGeminiAudioClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function createGeminiMediaBetaClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: 300_000,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

export async function generateJsonWithGemini<T>(options: {
  action: string;
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
  model?: string;
  allowLiteFallback?: boolean;
}): Promise<{ data: T; account: FailoverAccount; model: string }> {
  const primaryModel = options.model ?? 'gemini-3.5-flash-lite';
  const allowFallback = options.allowLiteFallback !== false && primaryModel !== 'gemini-3.5-flash-lite';

  const { result, account } = await runWithFailover({
    allowedProviders: ['gemini_env'],
    action: options.action,
    model: primaryModel,
    fn: async (acc) => {
      const apiKey = getKeyFromAccount(acc);
      const ai = createGeminiClient(apiKey);
      const signal = getActiveAbortSignal();
      const runCall = async (targetModel: string): Promise<T> => {
        throwIfAborted(signal);
        const interaction = await ai.interactions.create(
          {
            model: targetModel,
            input: options.prompt,
            system_instruction: options.systemInstruction,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: options.schema,
            },
            store: false,
          },
          signal ? { signal } : undefined,
        );
        const text = interaction.output_text?.trim();
        if (!text) {
          throw new Error('Gemini returned empty JSON output.');
        }
        return JSON.parse(text) as T;
      };

      try {
        const data = await runCall(primaryModel);
        return { data, model: primaryModel };
      } catch (err) {
        if (allowFallback && shouldFallbackToLiteModel(err)) {
          updateLiveFailoverModel(
            'gemini-3.5-flash-lite',
            `${acc.nickname}: ${primaryModel} busy/limited — retrying with gemini-3.5-flash-lite...`,
          );
          const data = await runCall('gemini-3.5-flash-lite');
          return { data, model: 'gemini-3.5-flash-lite' };
        }
        throw err;
      }
    },
  });
  return { data: result.data, account, model: result.model };
}

export async function generateTextWithSearch(options: {
  action: string;
  prompt: string;
  systemInstruction?: string;
  model?: string;
}): Promise<{ text: string; citations: Array<{ url: string; title?: string }>; account: FailoverAccount; model: string }> {
  const primaryModel = options.model ?? 'gemini-3.5-flash-lite';
  const { result, account } = await runWithFailover({
    allowedProviders: ['gemini_env'],
    action: options.action,
    model: primaryModel,
    fn: async (acc) => {
      const apiKey = getKeyFromAccount(acc);
      const ai = createGeminiClient(apiKey);
      const signal = getActiveAbortSignal();
      const runSearch = async (targetModel: string) => {
        throwIfAborted(signal);
        const interaction = await ai.interactions.create(
          {
            model: targetModel,
            input: options.prompt,
            system_instruction: options.systemInstruction,
            tools: [{ type: 'google_search' }],
            store: false,
          },
          signal ? { signal } : undefined,
        );
        const citations: Array<{ url: string; title?: string }> = [];
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    citations.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
        return {
          text: interaction.output_text ?? '',
          citations,
          model: targetModel,
        };
      };

      try {
        return await runSearch(primaryModel);
      } catch (err) {
        if (primaryModel !== 'gemini-3.5-flash-lite' && shouldFallbackToLiteModel(err)) {
          updateLiveFailoverModel(
            'gemini-3.5-flash-lite',
            `${acc.nickname}: ${primaryModel} busy/limited — retrying search with gemini-3.5-flash-lite...`,
          );
          return await runSearch('gemini-3.5-flash-lite');
        }
        throw err;
      }
    },
  });
  return { ...result, account };
}

export async function synthesizeVoiceWav(options: {
  text: string;
  voice: GeminiVoice;
  deliveryStyle?: string;
  sceneIndex?: number;
  action?: string;
}): Promise<{ wavBuffer: Buffer; account: FailoverAccount; model: string }> {
  const model = 'gemini-3.8-flash-lite-tts';
  const { result, account } = await runWithFailover({
    allowedProviders: ['gemini_env'],
    action: options.action ?? 'Voiceover TTS',
    sceneIndex: options.sceneIndex,
    fn: async (acc) => {
      const apiKey = getKeyFromAccount(acc);
      const audioAi = createGeminiAudioClient(apiKey);
      const cleanStyle = options.deliveryStyle?.trim();
      const signal = getActiveAbortSignal();
      throwIfAborted(signal);
      const interaction = await audioAi.interactions.create(
        {
          model,
          input: [
            {
              type: 'text',
              text: options.text,
              ...(cleanStyle
                ? {
                    annotations: [
                      {
                        type: 'speech_metadata' as const,
                        style: cleanStyle,
                      },
                    ],
                  }
                : {}),
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'en-US',
                voice: options.voice,
              },
            ],
          },
          store: false,
        },
        signal ? { signal } : undefined,
      );

      const audio = interaction.output_audio;
      if (!audio?.data) {
        throw new Error('Gemini 3.8 Flash-Lite TTS did not return audio output.');
      }
      return Buffer.from(audio.data, 'base64');
    },
  });

  return { wavBuffer: result, account, model };
}

export async function getOrCreateVoiceSample(options: {
  voice: GeminiVoice;
  deliveryStyle: string;
}): Promise<{ wavBuffer: Buffer; cached: boolean; accountName: string }> {
  const sampleText =
    'Every great story begins with a single frame—crafted with clarity, rhythm, and unmistakable voice.';
  const hash = createHash('sha256')
    .update(`${options.voice}|${options.deliveryStyle.trim()}|${sampleText}`)
    .digest('hex')
    .slice(0, 20);
  const cachePath = path.join(VOICE_CACHE_DIR, `${options.voice}-${hash}.wav`);

  try {
    const existing = await fs.readFile(cachePath);
    return { wavBuffer: existing, cached: true, accountName: 'Cached Preview' };
  } catch {
    // Generate and cache
  }

  const { wavBuffer, account } = await synthesizeVoiceWav({
    text: sampleText,
    voice: options.voice,
    deliveryStyle: options.deliveryStyle,
    action: `Voice preview (${options.voice})`,
  });
  await fs.mkdir(VOICE_CACHE_DIR, { recursive: true });
  await fs.writeFile(cachePath, wavBuffer);
  return { wavBuffer, cached: false, accountName: account.nickname };
}

export async function generateImageWithGeminiAccount(options: {
  account: FailoverAccount;
  prompt: string;
  aspectRatio: AspectRatio;
  referenceImages?: Array<{ mimeType: string; dataBase64: string }>;
  model?: string;
}): Promise<{ imageBuffer: Buffer; mimeType: string; model: string }> {
  const apiKey = getKeyFromAccount(options.account);
  const ai = createGeminiClient(apiKey);
  const model = options.model ?? 'gemini-3.1-flash-lite-image';

  const inputBlocks: Array<
    | { type: 'image'; data: string; mime_type: string }
    | { type: 'text'; text: string }
  > = [];

  for (const ref of options.referenceImages ?? []) {
    inputBlocks.push({
      type: 'image',
      data: ref.dataBase64,
      mime_type: ref.mimeType,
    });
  }
  inputBlocks.push({ type: 'text', text: options.prompt });

  const signal = getActiveAbortSignal();
  throwIfAborted(signal);
  const interaction = await ai.interactions.create(
    {
      model,
      input: inputBlocks.length === 1 ? options.prompt : inputBlocks,
      response_format: {
        type: 'image',
        aspect_ratio: options.aspectRatio,
      },
      store: false,
    },
    signal ? { signal } : undefined,
  );

  const img = interaction.output_image;
  if (!img?.data) {
    throw new Error('Gemini image generation did not return an image.');
  }
  return {
    imageBuffer: Buffer.from(img.data, 'base64'),
    mimeType: img.mime_type || 'image/png',
    model,
  };
}

export async function generateVideo5sWithGeminiAccount(options: {
  account: FailoverAccount;
  prompt: string;
  aspectRatio: AspectRatio;
  firstFrameBase64: string;
  firstFrameMimeType: string;
}): Promise<{ videoBuffer: Buffer; model: string }> {
  const apiKey = getKeyFromAccount(options.account);
  const mediaBetaAi = createGeminiMediaBetaClient(apiKey);
  const model = 'gemini-omni-1.2-flash';

  const signal = getActiveAbortSignal();
  throwIfAborted(signal);
  const interaction = await mediaBetaAi.interactions.create(
    {
      model,
      input: [
        {
          type: 'image',
          data: options.firstFrameBase64,
          mime_type: options.firstFrameMimeType,
        },
        {
          type: 'text',
          text: options.prompt,
        },
      ],
      background: false,
      store: false,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: options.aspectRatio,
        duration: '5s',
        resolution: '360p',
      },
    },
    { timeout: 300_000, ...(signal ? { signal } : {}) },
  );

  const videoPart = interaction.output_video;
  if (videoPart?.data) {
    return { videoBuffer: Buffer.from(videoPart.data, 'base64'), model };
  }
  if (videoPart?.uri) {
    const parsedUri = new URL(videoPart.uri);
    if (
      parsedUri.protocol !== 'https:' ||
      parsedUri.hostname !== 'generativelanguage.googleapis.com'
    ) {
      throw new Error(`Unexpected video output host: ${parsedUri.origin}`);
    }
    const upstream = await fetch(parsedUri, {
      headers: { 'x-goog-api-key': apiKey },
      signal: combineSignals(AbortSignal.timeout(60_000), signal),
    });
    if (!upstream.ok) {
      throw new Error(`Video download failed: HTTP ${upstream.status}`);
    }
    return { videoBuffer: Buffer.from(await upstream.arrayBuffer()), model };
  }
  throw new Error(`Gemini video did not return output (status: ${interaction.status ?? 'unknown'})`);
}
