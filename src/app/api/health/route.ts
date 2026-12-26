import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = await getDb();
    const restCount = await db.queryOne<{ cnt: number | string }>('SELECT COUNT(*) as cnt FROM restaurants');
    const dishCount = await db.queryOne<{ cnt: number | string }>('SELECT COUNT(*) as cnt FROM dishes');
    const hasCloudKey = Boolean(
      process.env.AI_GATEWAY_API_KEY ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
        process.env.GROQ_API_KEY ||
        process.env.OPENROUTER_API_KEY ||
        process.env.OPENAI_API_KEY
    );

    return NextResponse.json({
      ok: true,
      db: db.kind,
      restaurants: Number(restCount?.cnt ?? 0),
      dishes: Number(dishCount?.cnt ?? 0),
      llm_configured: hasCloudKey,
      ollama_url: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434/v1',
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Health check failed' },
      { status: 500 }
    );
  }
}
