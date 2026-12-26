import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const resultsPath = path.join(process.cwd(), 'evals', 'results.json');
    if (fs.existsSync(resultsPath)) {
      const parsed = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
      return NextResponse.json({ available: true, results: parsed });
    }
    return NextResponse.json({ available: false, results: null });
  } catch (err) {
    return NextResponse.json(
      { available: false, error: err instanceof Error ? err.message : 'Eval read error' },
      { status: 500 }
    );
  }
}
