import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { NextResponse } from 'next/server';
import { getDb } from './db';
import { resolveAddressCoords } from './geo';
import { normalizeAllergens, normalizeDiet } from './guardrails';
import { Diet, UserProfile } from './types';

export const AUTH_COOKIE_NAME = 'twiggy_token';
export const SESSION_COOKIE_NAME = 'twiggy_session';

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || 'twiggy-genie-session-hmac-secret-2026';
}

interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: string;
  address: string;
  address_lat: number;
  address_lng: number;
  diet: string;
  allergens: string;
  budget: number;
  is_eval: number | boolean;
  created_at: string;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(prefix = 'twg'): string {
  return `${prefix}_${crypto.randomBytes(24).toString('hex')}`;
}

function rowToUserProfile(row: DbUserRow): UserProfile {
  let allergens: string[] = [];
  try {
    const parsed = JSON.parse(row.allergens || '[]');
    if (Array.isArray(parsed)) allergens = normalizeAllergens(parsed);
  } catch {
    allergens = [];
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    address_lat: Number(row.address_lat),
    address_lng: Number(row.address_lng),
    diet: normalizeDiet(row.diet),
    allergens,
    budget: Number(row.budget),
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
  };
}

export async function issueTokenForUser(userId: string, label = 'session'): Promise<string> {
  const db = await getDb();
  const userRow = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = $1', [userId]);
  const prefix = label === 'eval' ? 'twg_eval' : 'twg';
  const rawToken = userRow
    ? `${prefix}.${signSessionSnapshot({
        user: rowToUserProfile(userRow),
        password_hash: userRow.password_hash || 'session_restored',
        exp: Date.now() + 1000 * 60 * 60 * 24 * 30,
        snap_at: Date.now(),
      })}`
    : generateOpaqueToken(prefix);
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO auth_tokens (token_hash, user_id, label, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [tokenHash, userId, label, now, null]
  );
  return rawToken;
}

const revokedTokenHashes =
  (globalThis as unknown as { __twiggyRevokedTokens?: Set<string> }).__twiggyRevokedTokens ??
  new Set<string>();
(globalThis as unknown as { __twiggyRevokedTokens?: Set<string> }).__twiggyRevokedTokens =
  revokedTokenHashes;

export async function revokeToken(rawToken: string): Promise<void> {
  const db = await getDb();
  const h = hashToken(rawToken);
  revokedTokenHashes.add(h);
  await db.execute('DELETE FROM auth_tokens WHERE token_hash = $1', [h]);
}

function verifySignedBearerToken(rawToken: string): SessionSnapshot | null {
  const firstDot = rawToken.indexOf('.');
  if (firstDot <= 0) return null;
  const prefix = rawToken.slice(0, firstDot);
  if (prefix !== 'twg' && prefix !== 'twg_eval') return null;
  return verifySessionSnapshot(rawToken.slice(firstDot + 1));
}

export async function authenticateToken(rawToken: string | null | undefined): Promise<UserProfile | null> {
  if (!rawToken || !rawToken.trim()) return null;
  const trimmed = rawToken.trim();
  const db = await getDb();
  const tokenHash = hashToken(trimmed);
  if (revokedTokenHashes.has(tokenHash)) return null;

  const row = await db.queryOne<DbUserRow>(
    `SELECT u.*
     FROM auth_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1`,
    [tokenHash]
  );
  if (row) return rowToUserProfile(row);

  // Serverless / ephemeral DB fallback: hydrate signed bearer token across cold instances
  const snap = verifySignedBearerToken(trimmed);
  if (snap) {
    const u = snap.user;
    await db.execute(
      `INSERT INTO users (id, email, password_hash, name, city, address, address_lat, address_lng, diet, allergens, budget, is_eval, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (id) DO NOTHING`,
      [
        u.id,
        u.email,
        snap.password_hash,
        u.name,
        u.city,
        u.address,
        u.address_lat,
        u.address_lng,
        u.diet,
        JSON.stringify(u.allergens),
        u.budget,
        u.is_eval ? 1 : 0,
        u.created_at,
      ]
    );
    await db.execute(
      `INSERT INTO auth_tokens (token_hash, user_id, label, created_at, expires_at)
       VALUES ($1, $2, 'restored_bearer', $3, $4)
       ON CONFLICT (token_hash) DO NOTHING`,
      [tokenHash, u.id, new Date().toISOString(), null]
    );
    const hydrated = await getUserById(u.id);
    return hydrated ?? u;
  }

  return null;
}

interface SessionSnapshot {
  user: UserProfile;
  password_hash: string;
  exp: number;
  snap_at?: number;
}

const globalForAuth = globalThis as unknown as {
  __twiggyProfileSyncMap?: Map<string, number>;
};
const containerProfileSyncMap =
  globalForAuth.__twiggyProfileSyncMap ?? new Map<string, number>();
globalForAuth.__twiggyProfileSyncMap = containerProfileSyncMap;

function profilesDiffer(a: UserProfile, b: UserProfile): boolean {
  return (
    a.name !== b.name ||
    a.city !== b.city ||
    a.address !== b.address ||
    a.diet !== b.diet ||
    Number(a.budget) !== Number(b.budget) ||
    JSON.stringify([...a.allergens].sort()) !== JSON.stringify([...b.allergens].sort())
  );
}

function signSessionSnapshot(snap: SessionSnapshot): string {
  const payload = Buffer.from(JSON.stringify(snap), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionSnapshot(raw: string | null | undefined): SessionSnapshot | null {
  if (!raw || !raw.includes('.')) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionSnapshot;
    if (!parsed?.user?.id || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function setAuthCookiesOnResponse(
  res: NextResponse,
  user: UserProfile,
  rawToken: string
): Promise<void> {
  const db = await getDb();
  const row = await db.queryOne<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
    user.id,
  ]);
  const passwordHash = row?.password_hash || 'session_restored';
  const maxAge = 60 * 60 * 24 * 30;
  const snapAt = Date.now();
  containerProfileSyncMap.set(user.id, snapAt);
  const snapCookie = signSessionSnapshot({
    user,
    password_hash: passwordHash,
    exp: snapAt + maxAge * 1000,
    snap_at: snapAt,
  });

  res.cookies.set(AUTH_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
  res.cookies.set(SESSION_COOKIE_NAME, snapCookie, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
}

export function clearAuthCookiesOnResponse(res: NextResponse): void {
  res.cookies.delete(AUTH_COOKIE_NAME);
  res.cookies.delete(SESSION_COOKIE_NAME);
}

export function getCookieFromRequest(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      const val = decodeURIComponent(rest.join('='));
      if (val) return val;
    }
  }
  return null;
}

export function extractBearerOrCookieToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return getCookieFromRequest(req, AUTH_COOKIE_NAME);
}

export async function authenticateRequest(req: Request): Promise<UserProfile | null> {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    return bearer ? authenticateToken(bearer) : null;
  }

  const cookieToken = getCookieFromRequest(req, AUTH_COOKIE_NAME);
  const fromDb = cookieToken ? await authenticateToken(cookieToken) : null;
  const rawSnap = getCookieFromRequest(req, SESSION_COOKIE_NAME);
  const snap = verifySessionSnapshot(rawSnap);

  if (fromDb && snap && snap.user.id === fromDb.id) {
    const snapAt = Number(snap.snap_at ?? 0);
    const localAt = containerProfileSyncMap.get(fromDb.id) ?? 0;
    if (snapAt > localAt && profilesDiffer(fromDb, snap.user)) {
      const synced = await updateUserProfile(fromDb.id, {
        name: snap.user.name,
        city: snap.user.city,
        address: snap.user.address,
        diet: snap.user.diet,
        allergens: snap.user.allergens,
        budget: snap.user.budget,
      }).catch(() => null);
      if (synced) {
        containerProfileSyncMap.set(fromDb.id, snapAt);
        return synced;
      }
    }
    return fromDb;
  }

  if (fromDb) {
    return fromDb;
  }

  // Serverless / ephemeral DB fallback: restore HMAC-signed session into this instance DB
  if (snap) {
    const db = await getDb();
    const u = snap.user;
    await db.execute(
      `INSERT INTO users (id, email, password_hash, name, city, address, address_lat, address_lng, diet, allergens, budget, is_eval, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (id) DO NOTHING`,
      [
        u.id,
        u.email,
        snap.password_hash,
        u.name,
        u.city,
        u.address,
        u.address_lat,
        u.address_lng,
        u.diet,
        JSON.stringify(u.allergens),
        u.budget,
        u.is_eval ? 1 : 0,
        u.created_at,
      ]
    );
    if (cookieToken) {
      await db.execute(
        `INSERT INTO auth_tokens (token_hash, user_id, label, created_at, expires_at)
         VALUES ($1, $2, 'restored', $3, $4)
         ON CONFLICT (token_hash) DO NOTHING`,
        [hashToken(cookieToken), u.id, new Date().toISOString(), null]
      );
    }
    const snapAt = Number(snap.snap_at ?? Date.now());
    containerProfileSyncMap.set(u.id, snapAt);
    const confirmed = await getUserById(u.id);
    if (confirmed) return confirmed;
    return u;
  }

  return null;
}

export async function signupUser(input: {
  email: string;
  password: string;
  name: string;
  city?: string;
  address?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
}): Promise<{ user: UserProfile; token: string }> {
  const db = await getDb();
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Valid email is required');
  }
  if (!input.password || input.password.length < 6) {
    throw new Error('Password must be at least 6 characters');
  }

  const existing = await db.queryOne<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  if (existing) {
    throw new Error('An account with this email already exists');
  }

  const loc = resolveAddressCoords(input.city || 'Bengaluru', input.address);
  const diet: Diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.round(Number(input.budget ?? 500)));
  const id = `user_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const passwordHash = await bcrypt.hash(input.password, 8);
  const now = new Date().toISOString();

  await db.execute(
    `INSERT INTO users (id, email, password_hash, name, city, address, address_lat, address_lng, diet, allergens, budget, is_eval, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      id,
      email,
      passwordHash,
      input.name.trim() || email.split('@')[0],
      loc.city,
      loc.address,
      loc.lat,
      loc.lng,
      diet,
      JSON.stringify(allergens),
      budget,
      0,
      now,
    ]
  );

  const token = await issueTokenForUser(id, 'session');
  const userRow = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = $1', [id]);
  if (!userRow) throw new Error('Failed to load created user');
  return { user: rowToUserProfile(userRow), token };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<{ user: UserProfile; token: string }> {
  const db = await getDb();
  const email = input.email.trim().toLowerCase();
  const row = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE email = $1', [email]);
  if (!row) {
    throw new Error(`No account found for ${email}. Check spelling or click Create Account.`);
  }
  const ok = await bcrypt.compare(input.password, row.password_hash);
  if (!ok) {
    throw new Error('Incorrect password. Double-check your password or click Forgot password? below.');
  }
  const token = await issueTokenForUser(row.id, 'session');
  return { user: rowToUserProfile(row), token };
}

async function ensurePasswordResetSchema() {
  const db = await getDb();
  await db.execute(
    'CREATE TABLE IF NOT EXISTS password_resets (email TEXT PRIMARY KEY, code TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)'
  );
  await db
    .execute('ALTER TABLE password_resets ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0')
    .catch(() => {});
}

export async function requestPasswordReset(emailInput: string): Promise<{
  email: string;
  verification_code: string;
  expires_in_minutes: number;
  delivery_mode: 'email' | 'demo';
}> {
  const db = await getDb();
  await ensurePasswordResetSchema();
  const email = emailInput.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  const row = await db.queryOne<DbUserRow>('SELECT id, email FROM users WHERE email = $1', [email]);
  if (!row) {
    throw new Error(`No account found for ${email}. Check the email or click Create Account.`);
  }
  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  await db.execute(
    `INSERT INTO password_resets (email, code, expires_at, attempts)
     VALUES ($1, $2, $3, 0)
     ON CONFLICT (email) DO UPDATE SET code = EXCLUDED.code, expires_at = EXCLUDED.expires_at, attempts = 0`,
    [email, code, expiresAt]
  );

  let delivery_mode: 'email' | 'demo' = 'demo';
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || 'Twiggy Genie <onboarding@resend.dev>',
        to: [email],
        subject: 'Twiggy Genie Password Reset Verification Code',
        html: `<p>Your Twiggy Genie password reset code is <strong>${code}</strong>. It expires in 15 minutes.</p>`,
      }),
    }).catch(() => null);
    if (emailRes?.ok) {
      delivery_mode = 'email';
    }
  }

  return { email, verification_code: code, expires_in_minutes: 15, delivery_mode };
}

export async function completePasswordReset(input: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<{ user: UserProfile; token: string }> {
  const db = await getDb();
  await ensurePasswordResetSchema();
  const email = input.email.trim().toLowerCase();
  const code = input.code.trim();
  if (!input.newPassword || input.newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  const resetRow = await db.queryOne<{
    email: string;
    code: string;
    expires_at: string;
    attempts?: number;
  }>('SELECT email, code, expires_at, attempts FROM password_resets WHERE email = $1', [email]);
  if (!resetRow) {
    throw new Error('Invalid verification code. Please request a fresh code.');
  }
  if (Date.now() > new Date(resetRow.expires_at).getTime()) {
    await db.execute('DELETE FROM password_resets WHERE email = $1', [email]);
    throw new Error('Verification code expired. Please request a new code.');
  }
  if (resetRow.code !== code) {
    const nextAttempts = Number(resetRow.attempts ?? 0) + 1;
    if (nextAttempts >= 5) {
      await db.execute('DELETE FROM password_resets WHERE email = $1', [email]);
      throw new Error('Too many incorrect verification attempts. Please request a fresh code.');
    }
    await db.execute('UPDATE password_resets SET attempts = $1 WHERE email = $2', [
      nextAttempts,
      email,
    ]);
    throw new Error('Invalid verification code. Please check the 6-digit code and try again.');
  }
  const userRow = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE email = $1', [email]);
  if (!userRow) {
    throw new Error('Account not found.');
  }
  const passwordHash = await bcrypt.hash(input.newPassword, 8);
  await db.execute('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, userRow.id]);
  await db.execute('DELETE FROM password_resets WHERE email = $1', [email]);
  const token = await issueTokenForUser(userRow.id, 'session');
  const updated = await getUserById(userRow.id);
  if (!updated) throw new Error('Failed to load user after password reset.');
  return { user: updated, token };
}

export async function loginDemoUser(): Promise<{ user: UserProfile; token: string }> {
  const db = await getDb();
  const row = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE email = $1', ['aarav@twiggy.in']);
  if (!row) {
    throw new Error('Demo user not found');
  }
  const token = await issueTokenForUser(row.id, 'demo');
  return { user: rowToUserProfile(row), token };
}

export async function createEvalUserAndToken(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  name?: string;
}): Promise<{ token: string; user: UserProfile }> {
  const db = await getDb();
  const id = `eval_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const email = `${id}@eval.twiggy.local`;
  const loc = resolveAddressCoords(profile.city || 'Bengaluru', profile.address);
  const diet = normalizeDiet(profile.diet);
  const allergens = normalizeAllergens(profile.allergens);
  const budget = Math.max(50, Math.round(Number(profile.budget ?? 500)));
  const now = new Date().toISOString();

  await db.execute(
    `INSERT INTO users (id, email, password_hash, name, city, address, address_lat, address_lng, diet, allergens, budget, is_eval, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      id,
      email,
      'eval_no_password',
      profile.name?.trim() || `Eval Tester (${loc.city})`,
      loc.city,
      loc.address,
      loc.lat,
      loc.lng,
      diet,
      JSON.stringify(allergens),
      budget,
      1,
      now,
    ]
  );

  const token = await issueTokenForUser(id, 'eval');
  const row = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = $1', [id]);
  if (!row) throw new Error('Failed to create eval user');
  return { token, user: rowToUserProfile(row) };
}

export async function getUserById(userId: string): Promise<UserProfile | null> {
  const db = await getDb();
  const row = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = $1', [userId]);
  return row ? rowToUserProfile(row) : null;
}

export async function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): Promise<UserProfile> {
  const db = await getDb();
  const existing = await getUserById(userId);
  if (!existing) throw new Error('User not found');

  const nextCity = patch.city !== undefined ? patch.city : existing.city;
  const nextAddrInput =
    patch.address !== undefined
      ? patch.address
      : patch.city !== undefined && patch.city !== existing.city
        ? undefined
        : existing.address;

  const loc = resolveAddressCoords(nextCity, nextAddrInput);
  const nextDiet = patch.diet !== undefined ? normalizeDiet(patch.diet) : existing.diet;
  const nextAllergens =
    patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : existing.allergens;
  const nextBudget =
    patch.budget !== undefined ? Math.max(50, Math.round(Number(patch.budget))) : existing.budget;
  const nextName = patch.name?.trim() || existing.name;

  await db.execute(
    `UPDATE users
     SET name = $1, city = $2, address = $3, address_lat = $4, address_lng = $5, diet = $6, allergens = $7, budget = $8
     WHERE id = $9`,
    [
      nextName,
      loc.city,
      loc.address,
      loc.lat,
      loc.lng,
      nextDiet,
      JSON.stringify(nextAllergens),
      nextBudget,
      userId,
    ]
  );

  const updated = await getUserById(userId);
  if (!updated) throw new Error('Failed to load updated profile');
  containerProfileSyncMap.set(userId, Date.now());
  return updated;
}
