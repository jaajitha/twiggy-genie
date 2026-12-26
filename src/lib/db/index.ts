import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';

export type SqlParam = string | number | boolean | null;

export interface DbClient {
  kind: 'postgres' | 'sqlite';
  query<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  execute(sql: string, params?: SqlParam[]): Promise<void>;
  execBatch(sql: string): Promise<void>;
}

function toSqliteSql(sql: string): string {
  return sql.replace(/\$\d+/g, '?');
}

function normalizeRow<T>(row: unknown): T {
  return row as T;
}

class PostgresClient implements DbClient {
  kind: 'postgres' = 'postgres';
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      ssl: connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
        ? undefined
        : { rejectUnauthorized: false },
      max: 10,
    });
  }

  async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const res = await this.pool.query(sql, params);
    return res.rows.map((r) => normalizeRow<T>(r));
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<void> {
    await this.pool.query(sql, params);
  }

  async execBatch(sql: string): Promise<void> {
    await this.pool.query(sql);
  }
}

class SqliteClient implements DbClient {
  kind: 'sqlite' = 'sqlite';
  private db: {
    exec: (sql: string) => void;
    prepare: (sql: string) => {
      all: (...args: unknown[]) => unknown[];
      get: (...args: unknown[]) => unknown;
      run: (...args: unknown[]) => unknown;
    };
  };

  constructor(dbPath: string) {
    const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown })
      .getBuiltinModule;
    const sqliteMod = getBuiltin?.('node:sqlite') as
      | { DatabaseSync: new (path: string) => SqliteClient['db'] }
      | undefined;
    if (!sqliteMod?.DatabaseSync) {
      throw new Error(
        'node:sqlite is unavailable in this runtime. Set DATABASE_URL (Postgres) or upgrade Node.js to 22.5+.'
      );
    }
    const { DatabaseSync } = sqliteMod;
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  }

  private normalizeParams(params: SqlParam[]): (string | number | null)[] {
    return params.map((p) => {
      if (typeof p === 'boolean') return p ? 1 : 0;
      if (p === undefined) return null;
      return p;
    });
  }

  async query<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const stmt = this.db.prepare(toSqliteSql(sql));
    const rows = stmt.all(...this.normalizeParams(params));
    return rows.map((r) => normalizeRow<T>({ ...(r as Record<string, unknown>) }));
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | null> {
    const stmt = this.db.prepare(toSqliteSql(sql));
    const row = stmt.get(...this.normalizeParams(params));
    return row ? normalizeRow<T>({ ...(row as Record<string, unknown>) }) : null;
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<void> {
    const stmt = this.db.prepare(toSqliteSql(sql));
    stmt.run(...this.normalizeParams(params));
  }

  async execBatch(sql: string): Promise<void> {
    this.db.exec(sql);
  }
}

const globalForDb = globalThis as unknown as {
  __twiggyDb?: DbClient;
  __twiggyDbInitPromise?: Promise<DbClient>;
};

function createRawDbClient(): DbClient {
  const pgUrl =
    process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (pgUrl && pgUrl.trim().length > 0) {
    return new PostgresClient(pgUrl.trim());
  }
  const defaultPath = process.env.VERCEL
    ? '/tmp/twiggy.db'
    : path.join(process.cwd(), 'data', 'twiggy.db');
  const dbPath = process.env.SQLITE_DB_PATH || defaultPath;
  return new SqliteClient(dbPath);
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function resolveDatasetDir(): string {
  const candidates = [
    path.join(process.cwd(), 'twiggy_genie_v1'),
    path.join(process.cwd(), '..', 'twiggy_genie_v1'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'restaurants.json'))) {
      return c;
    }
  }
  throw new Error('Could not locate twiggy_genie_v1 dataset directory');
}

async function seedDatasetAndDemoUser(db: DbClient): Promise<void> {
  const countRow = await db.queryOne<{ cnt: number | string }>('SELECT COUNT(*) as cnt FROM restaurants');
  const existingCount = Number(countRow?.cnt ?? 0);

  if (existingCount === 0) {
    const datasetDir = resolveDatasetDir();
    const restaurants: RawRestaurant[] = JSON.parse(
      fs.readFileSync(path.join(datasetDir, 'restaurants.json'), 'utf8')
    );
    const dishes: RawDish[] = JSON.parse(
      fs.readFileSync(path.join(datasetDir, 'dishes.json'), 'utf8')
    );

    if (db.kind === 'sqlite') {
      await db.execute('BEGIN');
    }
    try {
      const restChunk = 60;
      for (let i = 0; i < restaurants.length; i += restChunk) {
        const slice = restaurants.slice(i, i + restChunk);
        const params: SqlParam[] = [];
        const placeholders = slice
          .map((r, idx) => {
            const base = idx * 11;
            params.push(
              r.id,
              r.name,
              r.city,
              r.cuisine,
              r.description,
              r.lat,
              r.lng,
              r.rating,
              r.open_hours,
              r.is_open ? 1 : 0,
              r.price_band
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11})`;
          })
          .join(', ');
        await db.execute(
          `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
           VALUES ${placeholders}
           ON CONFLICT (id) DO NOTHING`,
          params
        );
      }

      const dishChunk = db.kind === 'postgres' ? 500 : 80;
      for (let i = 0; i < dishes.length; i += dishChunk) {
        const slice = dishes.slice(i, i + dishChunk);
        const params: SqlParam[] = [];
        const placeholders = slice
          .map((d, idx) => {
            const base = idx * 10;
            params.push(
              d.id,
              d.restaurant_id,
              d.name,
              d.veg_type,
              d.jain_friendly ? 1 : 0,
              d.spice_level,
              JSON.stringify(d.allergens ?? []),
              d.price,
              d.prep_minutes,
              d.rating
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`;
          })
          .join(', ');
        await db.execute(
          `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
           VALUES ${placeholders}
           ON CONFLICT (id) DO NOTHING`,
          params
        );
      }

      if (db.kind === 'sqlite') {
        await db.execute('COMMIT');
      }
    } catch (err) {
      if (db.kind === 'sqlite') {
        await db.execute('ROLLBACK');
      }
      throw err;
    }
  }

  // Seed default demo user with realistic past orders for G2 preference memory
  const demoEmail = 'aarav@twiggy.in';
  const existingDemo = await db.queryOne<{ id: string }>('SELECT id FROM users WHERE email = $1', [demoEmail]);
  if (!existingDemo) {
    const demoUserId = 'user_demo_aarav';
    const passwordHash = await bcrypt.hash('Twiggy@2026', 8);
    const now = new Date();
    const past1 = new Date(now.getTime() - 1000 * 60 * 60 * 48).toISOString();
    const past2 = new Date(now.getTime() - 1000 * 60 * 60 * 18).toISOString();

    await db.execute(
      `INSERT INTO users (id, email, password_hash, name, city, address, address_lat, address_lng, diet, allergens, budget, is_eval, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (id) DO NOTHING`,
      [
        demoUserId,
        demoEmail,
        passwordHash,
        'Aarav Sharma',
        'Bengaluru',
        '100 Feet Road, Indiranagar, Bengaluru',
        12.9784,
        77.6408,
        'veg',
        JSON.stringify(['peanut']),
        500,
        0,
        past1,
      ]
    );

    // Deterministic demo token hash for instant MCP testing if needed (displayed in UI too)
    const demoOrders = [
      {
        id: 'ORD-DEMO-101',
        restaurant_id: 'R001',
        restaurant_name: 'Chaat Hub 1',
        items: [
          {
            dish_id: 'D0001',
            dish_name: 'Mysore Masala Dosa',
            restaurant_id: 'R001',
            restaurant_name: 'Chaat Hub 1',
            veg_type: 'veg',
            spice_level: 4,
            quantity: 1,
            unit_price: 343,
            line_total: 343,
          },
        ],
        total: 343,
        placed_at: past1,
      },
      {
        id: 'ORD-DEMO-102',
        restaurant_id: 'R001',
        restaurant_name: 'Chaat Hub 1',
        items: [
          {
            dish_id: 'D0001',
            dish_name: 'Mysore Masala Dosa',
            restaurant_id: 'R001',
            restaurant_name: 'Chaat Hub 1',
            veg_type: 'veg',
            spice_level: 4,
            quantity: 1,
            unit_price: 343,
            line_total: 343,
          },
        ],
        total: 343,
        placed_at: past2,
      },
    ];

    for (const o of demoOrders) {
      await db.execute(
        `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, total, delivery_address, city, estimated_eta_minutes, timeline_json, confirmation_id, placed_at, updated_at, cancelled_at, sim_offset_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         ON CONFLICT (id) DO NOTHING`,
        [
          o.id,
          demoUserId,
          o.restaurant_id,
          o.restaurant_name,
          'DELIVERED',
          JSON.stringify(o.items),
          o.total,
          o.total,
          '100 Feet Road, Indiranagar, Bengaluru',
          'Bengaluru',
          22,
          JSON.stringify([
            { status: 'PLACED', timestamp: o.placed_at, note: 'Order placed' },
            { status: 'ACCEPTED', timestamp: o.placed_at, note: 'Restaurant accepted order' },
            { status: 'PREPARING', timestamp: o.placed_at, note: 'Chef preparing your food' },
            { status: 'OUT_FOR_DELIVERY', timestamp: o.placed_at, note: 'Rider picked up order' },
            { status: 'DELIVERED', timestamp: o.placed_at, note: 'Delivered safely' },
          ]),
          `conf_demo_${crypto.randomBytes(6).toString('hex')}`,
          o.placed_at,
          o.placed_at,
          null,
          0,
        ]
      );
    }
  }
}

const SCHEMA_SQL = fs.existsSync(path.join(process.cwd(), 'src', 'lib', 'db', 'schema.sql'))
  ? fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'db', 'schema.sql'), 'utf8')
  : '';

async function initDatabase(): Promise<DbClient> {
  const db = globalForDb.__twiggyDb ?? createRawDbClient();
  globalForDb.__twiggyDb = db;

  const schemaSql =
    SCHEMA_SQL ||
    fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'db', 'schema.sql'), 'utf8');
  await db.execBatch(schemaSql);
  await seedDatasetAndDemoUser(db);
  return db;
}

export async function getDb(): Promise<DbClient> {
  if (!globalForDb.__twiggyDbInitPromise) {
    globalForDb.__twiggyDbInitPromise = initDatabase().catch((err) => {
      globalForDb.__twiggyDbInitPromise = undefined;
      throw err;
    });
  }
  return globalForDb.__twiggyDbInitPromise;
}

export function resetDbForTests(customPath?: string): void {
  if (customPath) {
    process.env.SQLITE_DB_PATH = customPath;
  }
  globalForDb.__twiggyDb = undefined;
  globalForDb.__twiggyDbInitPromise = undefined;
}
