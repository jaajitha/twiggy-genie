import { authenticateRequest } from '@/lib/auth';
import { enforceRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const CULINARY_PROMPT =
  'Twiggy Genie Indian food delivery voice order: Masala Dosa, Mysore Masala Dosa, Idli Sambar, Medu Vada, Chaat Hub 1, Biryani Express, Spice House 7, Paneer Biryani, Chicken Biryani, Butter Chicken, Rogan Josh, Rasmalai, Gulab Jamun, Pani Puri, Pav Bhaji, spicy under 300, arriving in 30 minutes, make it two, swap paneer, yes confirm, place order, haan order kar do, kuch spicy bhejo.';

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return Response.json({ error: 'Please sign in to use voice ordering.' }, { status: 401 });
  }

  const limited = enforceRateLimit(req, {
    bucket: 'voice_transcribe',
    max: 20,
    windowMs: 60_000,
    userId: user.id,
  });
  if (limited) return limited;

  const groqKey = process.env.GROQ_API_KEY?.trim() || req.headers.get('x-groq-api-key')?.trim();
  if (!groqKey) {
    return Response.json(
      { error: 'Cloud voice transcription is not configured. Using browser microphone.' },
      { status: 503 }
    );
  }

  try {
    const form = await req.formData();
    const audio = form.get('audio');
    if (!(audio instanceof Blob) || audio.size < 100) {
      return Response.json({ error: 'Recorded audio was empty.' }, { status: 400 });
    }
    if (audio.size > 10 * 1024 * 1024) {
      return Response.json({ error: 'Voice clip too large (max 10 MB).' }, { status: 400 });
    }

    const mime = audio.type || 'audio/webm';
    const ext = mime.includes('mp4')
      ? 'mp4'
      : mime.includes('ogg')
        ? 'ogg'
        : mime.includes('wav')
          ? 'wav'
          : 'webm';

    const upstreamForm = new FormData();
    upstreamForm.append('file', audio, `voice-order.${ext}`);
    upstreamForm.append('model', 'whisper-large-v3-turbo');
    upstreamForm.append('language', 'en');
    upstreamForm.append('temperature', '0');
    upstreamForm.append('response_format', 'json');
    upstreamForm.append('prompt', CULINARY_PROMPT);

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
      },
      body: upstreamForm,
    });

    const data = (await res.json().catch(() => ({}))) as {
      text?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      return Response.json(
        { error: data.error?.message || `Transcription failed (${res.status})` },
        { status: res.status >= 500 ? 502 : res.status }
      );
    }

    const text = String(data.text || '').trim();
    return Response.json({
      ok: true,
      text,
      model: 'whisper-large-v3-turbo',
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Voice transcription failed' },
      { status: 500 }
    );
  }
}
