import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { getDb, resetDbForTests } from '../src/lib/db';
import { completePasswordReset, requestPasswordReset, signupUser } from '../src/lib/auth';
import { checkRateLimit, enforceRateLimit, resetRateLimiterForTests } from '../src/lib/rate-limit';
import { POST as forgotPasswordPost } from '../src/app/api/auth/forgot-password/route';
import { POST as chatPost } from '../src/app/api/chat/route';

const testDbFile = path.join(os.tmpdir(), `twiggy-hardening-${Date.now()}.db`);

test.before(async () => {
  resetRateLimiterForTests();
  resetDbForTests(testDbFile);
  await getDb();
});

test.after(() => {
  resetRateLimiterForTests();
  try {
    if (fs.existsSync(testDbFile)) fs.unlinkSync(testDbFile);
  } catch {}
});

test('sliding-window rate limiter blocks bursts and isolates different users/IPs', async () => {
  resetRateLimiterForTests();

  const a1 = checkRateLimit({ key: 'test:a', max: 2, windowMs: 10_000, now: 1000 });
  const a2 = checkRateLimit({ key: 'test:a', max: 2, windowMs: 10_000, now: 2000 });
  const a3 = checkRateLimit({ key: 'test:a', max: 2, windowMs: 10_000, now: 3000 });
  const b1 = checkRateLimit({ key: 'test:b', max: 2, windowMs: 10_000, now: 3000 });
  const aAfterWindow = checkRateLimit({ key: 'test:a', max: 2, windowMs: 10_000, now: 12_000 });

  assert.equal(a1.allowed, true);
  assert.equal(a2.allowed, true);
  assert.equal(a3.allowed, false);
  assert.ok(Number(a3.headers['Retry-After']) >= 1);
  assert.equal(b1.allowed, true);
  assert.equal(aAfterWindow.allowed, true);

  const req = new Request('http://127.0.0.1/api/test', {
    headers: { 'x-forwarded-for': '203.0.113.10' },
  });
  assert.equal(enforceRateLimit(req, { bucket: 'unit', max: 1, windowMs: 60_000 }), null);
  const blocked = enforceRateLimit(req, { bucket: 'unit', max: 1, windowMs: 60_000 });
  assert.ok(blocked);
  assert.equal(blocked.status, 429);
  const payload = (await blocked.json()) as { error: string };
  assert.equal(payload.error, 'RATE_LIMITED');
});

test('password reset locks out after 5 wrong verification attempts', async () => {
  const email = `lockout_${Date.now()}@test.in`;
  await signupUser({
    email,
    password: 'Password123',
    name: 'Lockout Tester',
    city: 'Bengaluru',
  });
  const issued = await requestPasswordReset(email);
  assert.equal(issued.delivery_mode, 'demo');

  for (let i = 0; i < 4; i++) {
    await assert.rejects(
      () => completePasswordReset({ email, code: '000000', newPassword: 'NewPassword123' }),
      /Invalid verification code/i
    );
  }

  // 5th wrong attempt invalidates the reset code cleanly
  await assert.rejects(
    () => completePasswordReset({ email, code: '000000', newPassword: 'NewPassword123' }),
    /Too many incorrect verification attempts/i
  );

  // Even the original valid code can no longer be used after lockout
  await assert.rejects(
    () => completePasswordReset({ email, code: issued.verification_code, newPassword: 'NewPassword123' }),
    /Invalid verification code/i
  );
});

test('forgot-password endpoint returns demo code without RESEND_API_KEY and hides it when email sends', async () => {
  resetRateLimiterForTests();
  const email = `emailmode_${Date.now()}@test.in`;
  await signupUser({
    email,
    password: 'Password123',
    name: 'Email Tester',
    city: 'Bengaluru',
  });

  // 1. Without RESEND_API_KEY -> delivery_mode: 'demo' with inline verification_code
  delete process.env.RESEND_API_KEY;
  const demoRes = await forgotPasswordPost(
    new Request('http://127.0.0.1/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
      body: JSON.stringify({ action: 'request', email }),
    })
  );
  assert.equal(demoRes.status, 200);
  const demoJson = (await demoRes.json()) as { delivery_mode: string; verification_code?: string };
  assert.equal(demoJson.delivery_mode, 'demo');
  assert.equal(demoJson.verification_code?.length, 6);

  // 2. With RESEND_API_KEY -> delivery_mode: 'email' and verification_code omitted from JSON
  const origFetch = globalThis.fetch;
  let capturedEmailBody = '';
  process.env.RESEND_API_KEY = 're_test_mock_key';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('api.resend.com/emails')) {
      capturedEmailBody = String(init?.body || '');
      return new Response(JSON.stringify({ id: 'email_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    const emailRes = await forgotPasswordPost(
      new Request('http://127.0.0.1/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.2' },
        body: JSON.stringify({ action: 'request', email }),
      })
    );
    assert.equal(emailRes.status, 200);
    const emailJson = (await emailRes.json()) as { delivery_mode: string; verification_code?: string };
    assert.equal(emailJson.delivery_mode, 'email');
    assert.equal(emailJson.verification_code, undefined);
    assert.ok(capturedEmailBody.includes(email));
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.RESEND_API_KEY;
  }
});

test('chat endpoint enforces per-user 429 rate limit cleanly', async () => {
  resetRateLimiterForTests();
  const { token } = await signupUser({
    email: `ratelimit_${Date.now()}@test.in`,
    password: 'Password123',
    name: 'Rate Tester',
    city: 'Bengaluru',
  });

  // 25 permitted within 60s; 26th must return 429
  for (let i = 0; i < 25; i++) {
    const res = await chatPost(
      new Request('http://127.0.0.1/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: [{ id: `m_${i}`, role: 'user', parts: [{ type: 'text', text: 'hi' }] }],
          llmOverride: { mode: 'instant' },
        }),
      })
    );
    assert.equal(res.status, 200);
  }

  const blocked = await chatPost(
    new Request('http://127.0.0.1/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messages: [{ id: 'm_26', role: 'user', parts: [{ type: 'text', text: 'hi' }] }],
        llmOverride: { mode: 'instant' },
      }),
    })
  );
  assert.equal(blocked.status, 429);
  const body = (await blocked.json()) as { error: string };
  assert.equal(body.error, 'RATE_LIMITED');
});
