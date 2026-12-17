import { Loader2, Play, Square, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../lib/requestManager.ts';
import { GEMINI_VOICES, type GeminiVoice } from '../types.ts';

interface VoiceControlProps {
  voice: GeminiVoice;
  deliveryStyle: string;
  onChangeVoice: (voice: GeminiVoice) => void;
  onChangeDelivery: (deliveryStyle: string) => void;
  compact?: boolean;
}

export function VoiceControl({
  voice,
  deliveryStyle,
  onChangeVoice,
  onChangeDelivery,
  compact = false,
}: VoiceControlProps) {
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  async function handlePlaySample() {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setPlaying(false);
      return;
    }

    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const blob = await api.previewVoice(voice, deliveryStyle);
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setPlaying(false);
      audio.onerror = () => {
        setPlaying(false);
        setError('Could not decode WAV sample in browser.');
      };
      await audio.play();
      setPlaying(true);
    } catch (err) {
      if (isRequestAbortError(err)) {
        setNotice('Stopped by user.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to generate voice preview.');
      }
    } finally {
      setLoading(false);
    }
  }

  const selectedMeta = GEMINI_VOICES.find((v) => v.id === voice) ?? GEMINI_VOICES[0];

  return (
    <div className="space-y-3">
      <div>
        <label className="block text-sm font-medium text-slate-800 mb-1.5">
          Narrator Voice <span className="text-slate-400 font-normal">· Gemini 3.8 Flash-Lite TTS</span>
        </label>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
          <select
            value={voice}
            onChange={(e) => onChangeVoice(e.target.value as GeminiVoice)}
            className="flex-1 min-w-[210px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            {GEMINI_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handlePlaySample}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
            title="Play voice demo sample"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
            ) : playing ? (
              <Square className="h-3.5 w-3.5 fill-slate-900 text-slate-900" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-slate-900 text-slate-900" />
            )}
            <span>{loading ? 'Generating...' : playing ? 'Stop Sample' : 'Hear Voice'}</span>
          </button>

          {loading && (
            <button
              type="button"
              onClick={() => abortAllActiveRequests()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <Square className="h-3.5 w-3.5 fill-amber-950" />
              <span>Stop</span>
            </button>
          )}
        </div>
        {!compact && (
          <p className="mt-1.5 text-xs text-slate-500 flex items-center gap-1.5">
            <Volume2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>{selectedMeta.character}</span>
          </p>
        )}
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-800 mb-1.5">
          Delivery Style Instructions <span className="text-slate-400 font-normal">· optional</span>
        </label>
        <input
          type="text"
          value={deliveryStyle}
          onChange={(e) => onChangeDelivery(e.target.value)}
          placeholder={selectedMeta.defaultDelivery}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
        />
      </div>

      {notice && (
        <p className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-md px-3 py-2">
          {notice}
        </p>
      )}
      {error && (
        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          {error}
        </p>
      )}
    </div>
  );
}
