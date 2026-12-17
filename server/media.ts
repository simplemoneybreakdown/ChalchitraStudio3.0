import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AspectRatio } from '../src/types.ts';

const execFileAsync = promisify(execFile);

export async function probeMediaDurationSec(absPath: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    absPath,
  ]);
  const parsed = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Could not determine media duration for ${path.basename(absPath)}`);
  }
  return parsed;
}

/**
 * Syncs one 5-second video clip to its narration audio per Section 14:
 * - If video > audio: trim video to audio length.
 * - If video < audio: slow down video to match audio length (no slowdown limit, no looping).
 */
export async function syncSceneClipToAudio(options: {
  videoPath: string;
  audioPath: string;
  outputPath: string;
  aspectRatio: AspectRatio;
}): Promise<{ videoDurationSec: number; audioDurationSec: number; speedFactor: number }> {
  const [videoDurationSec, audioDurationSec] = await Promise.all([
    probeMediaDurationSec(options.videoPath),
    probeMediaDurationSec(options.audioPath),
  ]);

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  const targetSize = options.aspectRatio === '9:16' ? '720:1280' : '1280:720';
  const scaleFilter = `scale=${targetSize}:force_original_aspect_ratio=decrease,pad=${targetSize}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p`;

  if (videoDurationSec >= audioDurationSec) {
    // Trim longer clip cleanly to narration length
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      options.videoPath,
      '-i',
      options.audioPath,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-vf',
      scaleFilter,
      '-t',
      audioDurationSec.toFixed(3),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-c:a',
      'aac',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      options.outputPath,
    ]);
    return { videoDurationSec, audioDurationSec, speedFactor: 1 };
  }

  // Video is shorter than narration: slow down via setpts with no slowdown limit
  const ptsFactor = audioDurationSec / videoDurationSec;
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    options.videoPath,
    '-i',
    options.audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-vf',
    `setpts=${ptsFactor.toFixed(6)}*PTS,${scaleFilter}`,
    '-t',
    audioDurationSec.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    options.outputPath,
  ]);

  return {
    videoDurationSec,
    audioDurationSec,
    speedFactor: Number((videoDurationSec / audioDurationSec).toFixed(3)),
  };
}

export async function stitchSyncedClipsToMp4(options: {
  syncedClipPaths: string[];
  outputPath: string;
}): Promise<void> {
  if (options.syncedClipPaths.length === 0) {
    throw new Error('No synced scene clips available to stitch.');
  }
  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  const listPath = `${options.outputPath}.concat.txt`;
  const lines = options.syncedClipPaths.map((p) => {
    const escaped = p.replace(/'/g, "'\\''");
    return `file '${escaped}'`;
  });
  await fs.writeFile(listPath, lines.join('\n'), 'utf8');
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listPath,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      options.outputPath,
    ]);
  } finally {
    await fs.rm(listPath, { force: true }).catch(() => undefined);
  }
}
