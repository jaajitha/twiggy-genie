/**
 * Client-side helpers for Twiggy Genie's Voice Assistant (TTS normalization,
 * chunked playback against Chrome's 15s cutoff, Web Audio chimes, and STT fixes).
 */

export function formatTextForSpeech(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`conf_[a-f0-9]+`/gi, 'confirmation locked')
    .replace(/\bconf_[a-f0-9]+\b/gi, 'confirmation locked')
    .replace(/#?(ORD-[A-Z0-9]+)/g, 'order $1')
    .replace(/₹\s*(\d[\d,]*)/g, '$1 rupees')
    .replace(/~(\d+)\s*mins?\b/gi, 'about $1 minutes')
    .replace(/(\d+)\s*[×x]\s*/gi, '$1 ')
    .replace(/[·|•]/g, ', ')
    .replace(/[*`#_~>⚠️🛡️🎉✔️✅❌🔒✨🍽️]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitSpeechChunks(text: string, maxLen = 185): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim().length > 0);
  const chunks: string[] = [];
  let buf = '';

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxLen) {
      if (buf) {
        chunks.push(buf);
        buf = '';
      }
      const words = trimmed.split(/\s+/);
      let part = '';
      for (const w of words) {
        if (part && part.length + w.length + 1 > maxLen) {
          chunks.push(part);
          part = w;
        } else {
          part = part ? `${part} ${w}` : w;
        }
      }
      if (part) chunks.push(part);
      continue;
    }

    if (buf && buf.length + trimmed.length + 1 > maxLen) {
      chunks.push(buf);
      buf = trimmed;
    } else {
      buf = buf ? `${buf} ${trimmed}` : trimmed;
    }
  }

  if (buf) chunks.push(buf);
  return chunks;
}

export function pickPreferredVoice(
  voices: SpeechSynthesisVoice[],
  hinglish: boolean
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    let score = 0;

    if (lang === 'en-in') score += 50;
    else if (hinglish && lang === 'hi-in') score += 40;
    else if (lang === 'en-gb') score += 30;
    else if (lang === 'en-us') score += 25;
    else if (lang.startsWith('en')) score += 15;

    if (/natural|neural|google|microsoft|rishi|neerja|heera|veena|samantha|aria/i.test(name)) {
      score += 12;
    }
    if (v.default) score += 3;
    return score;
  };

  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] ?? null;
}

export function isVoiceStopCommand(text: string): boolean {
  return /^(?:stop listening|stop voice|end voice|exit voice|turn off voice|mute voice|band karo|voice band karo)$/i.test(
    text.trim()
  );
}

export function normalizeVoiceOrderTranscript(raw: string): string {
  const cleaned = raw
    .replace(/\[(?:blank_audio|music|silence|applause|noise)\]/gi, ' ')
    .trim()
    .replace(/\b(?:szechuan|schezuan|sechuan|sezwan|shezwan|szechwan)\b/gi, 'Schezwan')
    .replace(/\bchart\s+hub\b/gi, 'Chaat Hub')
    .replace(/\bchat\s+hub\b/gi, 'Chaat Hub')
    .replace(/\b(?:biriyani|briyani)\b/gi, 'Biryani')
    .replace(/\bras\s+malai\b/gi, 'Rasmalai')
    .replace(/\bpanner\b/gi, 'Paneer')
    .replace(/\b(?:kadhai|karahi)\b/gi, 'Kadai')
    .replace(/\bsambhar\b/gi, 'Sambar')
    .replace(/\bparot(?:a|ta)\b/gi, 'Paratha')
    .replace(/\bmanchuria\b/gi, 'Manchurian')
    .replace(/\bidly\b/gi, 'Idli')
    .replace(/\b(?:rs\.?|rupees?)\s*(\d+)\b/gi, '₹$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[\p{L}\p{N}]/u.test(cleaned)) {
    return '';
  }
  return cleaned;
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Reuses a single unlocked browser AudioContext so repeated chimes and
 * MediaRecorder silence detection never hit the 6-context hardware cap.
 */
export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playVoiceCue(kind: 'start' | 'heard' | 'complete' | 'stop' | 'error'): void {
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const notes =
      kind === 'start'
        ? [523.25, 659.25, 783.99]
        : kind === 'heard'
          ? [783.99, 987.77]
          : kind === 'complete'
            ? [523.25, 659.25, 783.99, 1046.5]
            : kind === 'error'
              ? [349.23, 277.18]
              : [440, 329.63];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'error' ? 'triangle' : 'sine';
      const t0 = now + idx * 0.075;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {}
      };
      osc.start(t0);
      osc.stop(t0 + 0.17);
    });
  } catch {
    // Web Audio unavailable in headless / blocked contexts
  }
}
