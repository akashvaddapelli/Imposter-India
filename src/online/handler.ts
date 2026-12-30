/** One request in, one reply out. Storage is injected so the same code runs on Neon and in memory. */
import { words } from '../data/words.js';
import { apply, createRoom, GameError, join, viewFor, type Action, type RoomState } from './engine.js';

export type Stored = { state: RoomState; version: number; seen: Record<string, number> };
export type Store = {
  load(code: string): Promise<Stored | null>;
  /** False when the code is already taken. */
  create(state: RoomState): Promise<boolean>;
  /** False when somebody else saved first. */
  save(state: RoomState, version: number): Promise<boolean>;
  touch(code: string, playerId: string, now: number): Promise<void>;
};

export type Request = { op?: unknown; code?: unknown; name?: unknown; token?: unknown; action?: unknown };
export type Reply = { status: number; body: Record<string, unknown> };

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const AWAY_AFTER_MS = 15_000;
const HOST_GONE_MS = 45_000;

const fail = (status: number, error: string): Reply => ({ status, body: { error } });
const newCode = () => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const awayIn = (stored: Stored, now: number) => new Set(stored.state.members.filter(m => now - (stored.seen[m.id] ?? now) > AWAY_AFTER_MS).map(m => m.id));

export async function handle(store: Store, req: Request, now = Date.now()): Promise<Reply> {
  try {
    const newMember = () => ({ id: crypto.randomUUID().slice(0, 8), token: crypto.randomUUID(), name: req.name });

    if (req.op === 'create') {
      const member = newMember();
      for (let i = 0; i < 6; i++) {
        const state = createRoom(newCode(), member, now);
        if (await store.create(state)) {
          await store.touch(state.code, member.id, now);
          return { status: 200, body: { token: member.token, view: viewFor(state, member.id) } };
        }
      }
      return fail(503, 'Could not create a room. Try again.');
    }

    const code = typeof req.code === 'string' ? req.code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) : '';
    // Retry when two phones change the room at the same moment.
    for (let attempt = 0; attempt < 8; attempt++) {
      const stored = code.length === 4 ? await store.load(code) : null;
      if (!stored) return fail(404, 'Room not found. Check the code.');
      const { state, version } = stored;

      if (req.op === 'join') {
        const member = newMember();
        const next = join(state, member);
        if (!(await store.save(next, version))) continue;
        await store.touch(code, member.id, now);
        return { status: 200, body: { token: member.token, view: viewFor(next, member.id) } };
      }

      const me = state.members.find(m => m.token === req.token);
      if (!me) return fail(403, 'You are no longer in this room.');
      stored.seen[me.id] = now;

      if (req.op === 'poll') {
        await store.touch(code, me.id, now);
        let next = state;
        // A vanished host must not freeze the game.
        if (me.id !== state.hostId && now - (stored.seen[state.hostId] ?? now) > HOST_GONE_MS) {
          next = { ...state, hostId: me.id };
          if (!(await store.save(next, version))) continue;
        }
        return { status: 200, body: { view: viewFor(next, me.id, awayIn(stored, now)) } };
      }

      if (req.op === 'action' && req.action && typeof req.action === 'object') {
        const action = req.action as Action;
        const next = apply(state, me.id, action, { words, now });
        if (!(await store.save(next, version))) continue;
        await store.touch(code, me.id, now);
        return { status: 200, body: action.type === 'leave' ? { left: true } : { view: viewFor(next, me.id, awayIn(stored, now)) } };
      }
      return fail(400, 'Unknown request.');
    }
    return fail(409, 'The room is busy. Try again.');
  } catch (error) {
    if (error instanceof GameError) return fail(400, error.message);
    console.error(error);
    return fail(500, 'Something went wrong on the server.');
  }
}
