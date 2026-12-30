import { neon } from '@neondatabase/serverless';
import { handle, type Request, type Store } from '../src/online/handler.js';
import type { RoomState } from '../src/online/engine.js';

type Res = { status(code: number): Res; json(body: unknown): void; setHeader(name: string, value: string): void };

function neonStore(url: string): Store {
  const sql = neon(url);
  return {
    async load(code) {
      const rows = await sql`SELECT state, version, seen FROM ii_rooms WHERE code = ${code}`;
      return rows[0] ? { state: rows[0].state as RoomState, version: rows[0].version as number, seen: rows[0].seen as Record<string, number> } : null;
    },
    async create(state) {
      await sql`DELETE FROM ii_rooms WHERE updated_at < now() - interval '6 hours'`;
      const rows = await sql`INSERT INTO ii_rooms (code, state) VALUES (${state.code}, ${JSON.stringify(state)}::jsonb) ON CONFLICT (code) DO NOTHING RETURNING code`;
      return rows.length === 1;
    },
    async save(state, version) {
      const rows = await sql`UPDATE ii_rooms SET state = ${JSON.stringify(state)}::jsonb, version = version + 1, updated_at = now()
        WHERE code = ${state.code} AND version = ${version} RETURNING code`;
      return rows.length === 1;
    },
    async touch(code, playerId, now) {
      await sql`UPDATE ii_rooms SET seen = seen || jsonb_build_object(${playerId}::text, ${now}::bigint), updated_at = now() WHERE code = ${code}`;
    },
  };
}

let ready: Promise<Store> | null = null;

/** Creates the table on first use, so there is no SQL to run by hand. */
async function setUp(url: string): Promise<Store> {
  await neon(url)`CREATE TABLE IF NOT EXISTS ii_rooms (
    code text PRIMARY KEY,
    state jsonb NOT NULL,
    version integer NOT NULL DEFAULT 1,
    seen jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`;
  return neonStore(url);
}

export default async function handler(req: { method?: string; body?: unknown }, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const url = process.env.DATABASE_URL;
  if (!url) return res.status(503).json({ error: 'Online rooms are not set up yet: the database is not connected.' });
  try {
    ready ??= setUp(url);
    const reply = await handle(await ready, (req.body ?? {}) as Request);
    res.status(reply.status).json(reply.body);
  } catch (error) {
    ready = null;
    console.error(error);
    res.status(500).json({ error: 'Could not reach the game database.' });
  }
}
