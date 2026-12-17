import { randomUUID } from 'node:crypto';
import type { ResearchBrief, TextAnalysisModel, YouTubeSource } from '../src/types.ts';
import { combineSignals, getActiveAbortSignal, throwIfAborted } from './abortContext.ts';
import { generateJsonWithGemini, generateTextWithSearch } from './gemini.ts';

export function extractYouTubeVideoId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    if (
      u.hostname === 'youtu.be' ||
      u.hostname === 'www.youtu.be'
    ) {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      u.hostname === 'youtube.com' ||
      u.hostname === 'www.youtube.com' ||
      u.hostname === 'm.youtube.com'
    ) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const shortsMatch = u.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
      if (shortsMatch) return shortsMatch[1];
    }
  } catch {
    // not a valid URL
  }
  return null;
}

async function fetchYouTubeApiSearch(
  query: string,
  allTimeCount: number,
  recentCount: number,
): Promise<YouTubeSource[]> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) return [];

  const fetchBucket = async (
    bucket: 'all_time' | 'recent',
    count: number,
    publishedAfter?: string,
  ): Promise<YouTubeSource[]> => {
    if (count <= 0) return [];
    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('order', 'viewCount');
    searchUrl.searchParams.set('maxResults', String(Math.min(25, count * 2)));
    searchUrl.searchParams.set('q', query);
    searchUrl.searchParams.set('key', apiKey);
    if (publishedAfter) {
      searchUrl.searchParams.set('publishedAfter', publishedAfter);
    }

    const res = await fetch(searchUrl, {
      signal: combineSignals(AbortSignal.timeout(15_000), getActiveAbortSignal()),
    });
    if (!res.ok) {
      throw new Error(`YouTube Data API search failed (${res.status})`);
    }
    const json = (await res.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string; channelTitle?: string; publishedAt?: string };
      }>;
    };

    const ids = (json.items ?? [])
      .map((i) => i.id?.videoId)
      .filter((id): id is string => Boolean(id));
    if (ids.length === 0) return [];

    const statsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    statsUrl.searchParams.set('part', 'statistics,snippet');
    statsUrl.searchParams.set('id', ids.join(','));
    statsUrl.searchParams.set('key', apiKey);
    const statsRes = await fetch(statsUrl, {
      signal: combineSignals(AbortSignal.timeout(15_000), getActiveAbortSignal()),
    });
    const statsJson = statsRes.ok
      ? ((await statsRes.json()) as {
          items?: Array<{
            id?: string;
            snippet?: { title?: string; channelTitle?: string; publishedAt?: string };
            statistics?: { viewCount?: string };
          }>;
        })
      : { items: [] };

    const items = statsJson.items ?? [];
    items.sort((a, b) => Number(b.statistics?.viewCount ?? 0) - Number(a.statistics?.viewCount ?? 0));

    return items.slice(0, count).map((item) => ({
      id: `yt-${randomUUID().slice(0, 8)}`,
      videoId: item.id,
      title: item.snippet?.title || 'Untitled YouTube Video',
      channel: item.snippet?.channelTitle || 'Unknown Channel',
      url: `https://www.youtube.com/watch?v=${item.id}`,
      bucket,
      viewCount: Number(item.statistics?.viewCount ?? 0) || undefined,
      publishedAt: item.snippet?.publishedAt,
      transcriptStatus: 'pending',
      included: true,
    }));
  };

  const sixMonthsAgo = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [allTime, recent] = await Promise.all([
    fetchBucket('all_time', allTimeCount),
    fetchBucket('recent', recentCount, sixMonthsAgo),
  ]);

  const seen = new Set<string>();
  const combined: YouTubeSource[] = [];
  for (const item of [...allTime, ...recent]) {
    const key = item.videoId || item.url;
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(item);
  }
  return combined;
}

export async function searchYouTubeSources(options: {
  topic: string;
  angle?: string;
  totalCount?: number;
  model?: TextAnalysisModel;
}): Promise<{ sources: YouTubeSource[]; method: 'youtube_api' | 'gemini_search' }> {
  const total = Math.max(2, Math.min(20, options.totalCount ?? 10));
  const allTimeCount = Math.ceil(total * 0.6);
  const recentCount = total - allTimeCount;
  const query = [options.topic.trim(), options.angle?.trim()].filter(Boolean).join(' ');

  if (process.env.YOUTUBE_API_KEY) {
    try {
      const apiSources = await fetchYouTubeApiSearch(query, allTimeCount, recentCount);
      if (apiSources.length > 0) {
        return { sources: apiSources, method: 'youtube_api' };
      }
    } catch (err) {
      throwIfAborted();
      // Fall through to grounded search if quota exhausted
      void err;
    }
  }

  // Fallback: Gemini Google Search grounding targeting real YouTube watch URLs
  const searchRes = await generateTextWithSearch({
    action: 'YouTube viral research search',
    model: options.model ?? 'gemini-3.5-flash-lite',
    systemInstruction:
      'Find real, high-performing YouTube videos on the user topic. Do not apply language, view, or date exclusions—return the most-watched all-time videos first, plus top recent viral uploads.',
    prompt: `Find ${total} real YouTube videos about "${query}":
- First ${allTimeCount} videos: most viral and most-watched of all time on this topic.
- Next ${recentCount} videos: most viral recent uploads on this topic.
For each video, provide the exact https://www.youtube.com/watch?v=... URL, video title, channel name, and whether it is all_time or recent.`,
  });

  const videoMap = new Map<string, YouTubeSource>();
  for (const cite of searchRes.citations) {
    const vid = extractYouTubeVideoId(cite.url);
    if (!vid || videoMap.has(vid)) continue;
    videoMap.set(vid, {
      id: `yt-${randomUUID().slice(0, 8)}`,
      videoId: vid,
      title: cite.title || `YouTube Video (${vid})`,
      channel: 'YouTube Creator',
      url: `https://www.youtube.com/watch?v=${vid}`,
      bucket: videoMap.size < allTimeCount ? 'all_time' : 'recent',
      transcriptStatus: 'pending',
      included: true,
    });
  }

  // Also parse any YouTube URLs directly inside output_text
  const urlMatches = searchRes.text.match(/https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)[a-zA-Z0-9_-]{11}/g) ?? [];
  for (const rawUrl of urlMatches) {
    const vid = extractYouTubeVideoId(rawUrl);
    if (!vid || videoMap.has(vid)) continue;
    videoMap.set(vid, {
      id: `yt-${randomUUID().slice(0, 8)}`,
      videoId: vid,
      title: `YouTube Video (${vid})`,
      channel: 'YouTube Creator',
      url: `https://www.youtube.com/watch?v=${vid}`,
      bucket: videoMap.size < allTimeCount ? 'all_time' : 'recent',
      transcriptStatus: 'pending',
      included: true,
    });
  }

  return {
    sources: Array.from(videoMap.values()).slice(0, total),
    method: 'gemini_search',
  };
}

export async function fetchTranscriptForVideo(videoId: string): Promise<{
  transcript: string | null;
  title?: string;
  channel?: string;
}> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return { transcript: null };
  }

  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const res = await fetch(watchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: combineSignals(AbortSignal.timeout(12_000), getActiveAbortSignal()),
    });
    if (!res.ok) return { transcript: null };
    const html = await res.text();

    const titleMatch = html.match(/<title>(.*?)<\/title>/i);
    const parsedTitle = titleMatch
      ? titleMatch[1].replace(/\s*-\s*YouTube\s*$/i, '').trim()
      : undefined;

    const playerMatch = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\})\s*;/s);
    if (!playerMatch) return { transcript: null, title: parsedTitle };

    const playerData = JSON.parse(playerMatch[1]) as {
      videoDetails?: { title?: string; author?: string };
      captions?: {
        playerCaptionsTracklistRenderer?: {
          captionTracks?: Array<{ baseUrl?: string; languageCode?: string; kind?: string }>;
        };
      };
    };

    const tracks = playerData.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
    if (tracks.length === 0) {
      return {
        transcript: null,
        title: playerData.videoDetails?.title || parsedTitle,
        channel: playerData.videoDetails?.author,
      };
    }

    // Prefer manual captions over auto-generated, otherwise take the first track (no language filter)
    const chosen = tracks.find((t) => t.kind !== 'asr') ?? tracks[0];
    if (!chosen.baseUrl) return { transcript: null };

    const captionUrl = new URL(chosen.baseUrl);
    if (
      captionUrl.protocol !== 'https:' ||
      !captionUrl.hostname.endsWith('.youtube.com')
    ) {
      return { transcript: null };
    }
    captionUrl.searchParams.set('fmt', 'json3');

    const capRes = await fetch(captionUrl, {
      signal: combineSignals(AbortSignal.timeout(10_000), getActiveAbortSignal()),
    });
    if (!capRes.ok) return { transcript: null };
    const capJson = (await capRes.json()) as {
      events?: Array<{ segs?: Array<{ utf8?: string }> }>;
    };
    const words: string[] = [];
    for (const ev of capJson.events ?? []) {
      for (const seg of ev.segs ?? []) {
        if (seg.utf8) words.push(seg.utf8.replace(/\n/g, ' ').trim());
      }
    }
    const transcript = words.join(' ').replace(/\s+/g, ' ').trim();
    return {
      transcript: transcript.length > 30 ? transcript.slice(0, 18_000) : null,
      title: playerData.videoDetails?.title || parsedTitle,
      channel: playerData.videoDetails?.author,
    };
  } catch (err) {
    throwIfAborted();
    void err;
    return { transcript: null };
  }
}

export async function analyzeSourcesToBrief(options: {
  topic: string;
  angle: string;
  targetLengthSec: number;
  sources: YouTubeSource[];
  model?: TextAnalysisModel;
}): Promise<{ brief: ResearchBrief; costUsd: number; accountName: string; model: string }> {
  const included = options.sources.filter((s) => s.included);
  const sourcesBlock = included
    .map((s, idx) => {
      const views = s.viewCount ? `${s.viewCount.toLocaleString()} views` : 'views n/a';
      const transcriptExcerpt = s.transcript
        ? s.transcript.slice(0, 4500)
        : '[No transcript available — analyze based on title, positioning, and topic angle]';
      return `Source ${idx + 1}: "${s.title}" by ${s.channel} (${s.bucket}, ${views})\nURL: ${s.url}\nTranscript:\n${transcriptExcerpt}`;
    })
    .join('\n\n---\n\n');

  const schema = {
    type: 'object',
    properties: {
      hookPatterns: {
        type: 'array',
        items: { type: 'string' },
        description: '3 to 5 specific opening hook patterns observed across top videos.',
      },
      structureAndPacing: {
        type: 'string',
        description: 'Narrative beat structure and pacing cadence that keeps retention high.',
      },
      typicalLength: {
        type: 'string',
        description: 'Observed pacing and length fit compared to our target duration.',
      },
      keyPointsCovered: {
        type: 'array',
        items: { type: 'string' },
        description: 'Core points viewers expect on this topic.',
      },
      contentGapsAndAngles: {
        type: 'array',
        items: { type: 'string' },
        description: 'Underserved angles, unanswered questions, or fresher framing.',
      },
      tone: {
        type: 'string',
        description: 'Recommended storytelling tone.',
      },
      recommendedAngle: {
        type: 'string',
        description: 'Original differentiated angle for our video.',
      },
      summary: {
        type: 'string',
        description: 'Concise readable executive brief (2 short paragraphs).',
      },
    },
    required: [
      'hookPatterns',
      'structureAndPacing',
      'typicalLength',
      'keyPointsCovered',
      'contentGapsAndAngles',
      'tone',
      'recommendedAngle',
      'summary',
    ],
  };

  const chosenModel: TextAnalysisModel = options.model ?? 'gemini-3.5-flash-lite';
  const { data, account, model: actualModel } = await generateJsonWithGemini<Omit<ResearchBrief, 'approved'>>({
    action: 'YouTube transcript analysis',
    model: chosenModel,
    systemInstruction:
      'You are an editorial YouTube strategist. Analyze patterns across top videos strictly as structural inspiration. Never copy or reproduce passages from transcripts; synthesize original patterns and highlight unexplored content gaps.',
    prompt: `Topic: ${options.topic}
Target Angle: ${options.angle || 'General high-retention audience'}
Our Video Target Duration: ${options.targetLengthSec} seconds

Analyze these ${included.length} source videos:\n\n${sourcesBlock}`,
    schema,
  });

  return {
    brief: { ...data, approved: true },
    costUsd: actualModel === 'gemini-3.5-flash-lite' ? 0.005 : 0.02,
    accountName: account.nickname,
    model: actualModel,
  };
}
