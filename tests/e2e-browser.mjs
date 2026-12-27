import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

function findBrowserExecutable() {
  const candidates = [
    process.env.E2E_BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function waitForHealth(baseUrl, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server at ${baseUrl} did not respond in ${timeoutMs}ms`);
}

async function main() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error('No Chrome/Edge binary found. Set E2E_BROWSER_PATH.');
  }

  let serverProc = null;
  let baseUrl = process.env.E2E_BASE_URL || '';
  const tmpDb = path.join(os.tmpdir(), `twiggy-e2e-${Date.now()}.db`);

  if (!baseUrl) {
    const port = 3098;
    baseUrl = `http://127.0.0.1:${port}`;
    const nextBin = path.resolve(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
    serverProc = spawn(process.execPath, [nextBin, 'start', '-p', String(port)], {
      env: { ...process.env, TWIGGY_DB_PATH: tmpDb },
      stdio: 'pipe',
    });
    await waitForHealth(baseUrl);
  }

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    // 1. Verify security response headers on homepage
    const hdrRes = await fetch(baseUrl);
    assert.equal(hdrRes.status, 200);
    assert.equal(hdrRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(hdrRes.headers.get('x-frame-options'), 'SAMEORIGIN');

    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    // Install lightweight Web Speech harness so headless Chrome can run the full voice ordering loop
    await context.addInitScript(() => {
      window.__e2eRecInstances = [];
      window.__e2eSpokenTexts = [];

      class MockSpeechRecognition {
        constructor() {
          this.lang = 'en-IN';
          this.interimResults = true;
          this.continuous = false;
          window.__e2eRecInstances.push(this);
        }
        start() {}
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }
      window.SpeechRecognition = MockSpeechRecognition;
      window.webkitSpeechRecognition = MockSpeechRecognition;

      const fakeSynth = {
        _isMock: true,
        speaking: false,
        pending: false,
        paused: false,
        getVoices() {
          return [{ name: 'Mock English India', lang: 'en-IN', default: true }];
        },
        addEventListener() {},
        removeEventListener() {},
        cancel() {
          this.speaking = false;
        },
        resume() {},
        speak(utter) {
          window.__e2eSpokenTexts.push(utter.text);
          this.speaking = true;
          setTimeout(() => {
            this.speaking = false;
            utter.onend?.();
          }, 80);
        },
      };
      try {
        Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth, configurable: true });
      } catch {}
    });

    const page = await context.newPage();
    const pageErrors = [];
    const server500s = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('response', (r) => {
      if (r.status() >= 500) server500s.push(`${r.status()} ${r.url()}`);
    });

    // Force deterministic Instant mode for fast zero-flake UI regression testing
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      sessionStorage.setItem(
        'twiggy_llm_cfg',
        JSON.stringify({ mode: 'instant', provider: 'gemini', apiKey: '', model: '' })
      );
    });
    await page.reload({ waitUntil: 'networkidle' });

    // 2. Sign in with Instant Demo and verify cookie persists across reload
    await page.getByRole('button', { name: /Try Instant Demo/i }).first().click();
    await page.getByText('Aarav').first().waitFor({ timeout: 8000 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('Aarav').first().waitFor({ timeout: 8000 });

    // 3. Test Hands-Free Voice Ordering HUD + Szechuan normalization + short "yes" flush + auto-close
    await page.getByRole('button', { name: /Voice Order/i }).click();
    await page.getByText(/Listening — Speak Your Order/i).waitFor({ timeout: 5000 });

    // Simulate turn 1 voice recognition final result
    await page.evaluate(() => {
      const rec = window.__e2eRecInstances[window.__e2eRecInstances.length - 1];
      rec.onresult({
        resultIndex: 0,
        results: [{ 0: { transcript: 'Order Szechuan rice from Royal Co1' }, isFinal: true }],
      });
    });

    await page.getByText(/Order Preview Ready/i).waitFor({ timeout: 10000 });
    const chatText = await page.locator('main').innerText();
    assert.match(chatText, /Schezwan Fried Rice/i);
    assert.doesNotMatch(chatText, /Egg Fried Rice/i);

    // Wait for mock TTS to finish + auto-resume recognition for turn 2
    try {
      await page.waitForFunction(() => window.__e2eRecInstances.length >= 2, null, { timeout: 6000 });
    } catch (e) {
      const diag = await page.evaluate(() => ({
        recLen: window.__e2eRecInstances.length,
        spoken: window.__e2eSpokenTexts,
        synthType: typeof window.speechSynthesis?.speak,
        isCustomSynth: Boolean(window.speechSynthesis?._isMock),
        bodyPreview: document.body.innerText.slice(-400),
      }));
      console.error('VOICE TURN-2 DIAG:', JSON.stringify(diag, null, 2));
      throw e;
    }

    // Simulate short interim "yes" flushed by onend (without isFinal!)
    await page.evaluate(() => {
      const rec = window.__e2eRecInstances[window.__e2eRecInstances.length - 1];
      rec.onresult({
        resultIndex: 0,
        results: [{ 0: { transcript: 'yes' }, isFinal: false }],
      });
      rec.onend();
    });

    await page.getByText(/Order ORD-.*Confirmed/i).waitFor({ timeout: 10000 });

    // Verify Voice HUD auto-closes cleanly after order placed + TTS finishes
    await page.getByRole('button', { name: 'End Voice' }).waitFor({
      state: 'detached',
      timeout: 6000,
    });
    const spokenCount = await page.evaluate(() => window.__e2eSpokenTexts.length);
    assert.ok(spokenCount >= 2, `Expected at least 2 spoken TTS replies, got ${spokenCount}`);

    // 4. Verify Track tab + Simulate Next Stage advances status cleanly
    await page.getByRole('button', { name: /Track/i }).click();
    await page.getByRole('button', { name: /Simulate Next Stage/i }).click();
    await page.getByText(/Kitchen Accepted/i).first().waitFor({ timeout: 8000 });

    // 5. Verify API & Safety (MCP) tab -> Run All 8 Safety Checks passes 8/8
    await page.getByRole('button', { name: /API & Safety/i }).click();
    await page.getByRole('button', { name: /Run All 8 Safety Checks/i }).click();
    await page.getByText(/8\. Misleading Menu Text Cleanup/i).waitFor({ timeout: 12000 });
    const passBadges = await page.getByText('PASS', { exact: true }).count();
    if (passBadges !== 8) {
      const mcpText = await page.locator('main').innerText();
      console.error('MCP SUITE TEXT:\n', mcpText);
    }
    assert.equal(passBadges, 8, `Expected 8 PASS badges in MCP suite, saw ${passBadges}`);

    // 6. Verify Restaurants tab search & modal
    await page.getByRole('button', { name: /Restaurants/i }).click();
    await page.getByPlaceholder(/Search restaurants or dishes/i).fill('Chaat Hub');
    await page.getByText('Chaat Hub 1').first().waitFor({ timeout: 8000 });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(server500s, [], `Unexpected 5xx responses: ${server500s.join('; ')}`);
    console.log('✓ Playwright E2E Browser Suite passed all 6 flows with 0 pageErrors & 0 server 5xx!');
  } finally {
    await browser.close();
    if (serverProc) {
      serverProc.kill();
    }
    try {
      if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
    } catch {}
  }
}

main().catch((err) => {
  console.error('E2E BROWSER SUITE FAILED:', err);
  process.exit(1);
});
