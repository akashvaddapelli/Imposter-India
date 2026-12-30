/** Used by tests and `npm run dev`, so online rooms work locally without a database. */
import type { RoomState } from './engine.js';
import type { Store } from './handler.js';

export function memoryStore(): Store {
  const rooms = new Map<string, { state: string; version: number; seen: Record<string, number> }>();
  return {
    async load(code) {
      const r = rooms.get(code);
      return r ? { state: JSON.parse(r.state) as RoomState, version: r.version, seen: { ...r.seen } } : null;
    },
    async create(state) {
      if (rooms.has(state.code)) return false;
      rooms.set(state.code, { state: JSON.stringify(state), version: 1, seen: {} });
      return true;
    },
    async save(state, version) {
      const r = rooms.get(state.code);
      if (!r || r.version !== version) return false;
      r.state = JSON.stringify(state);
      r.version += 1;
      return true;
    },
    async touch(code, playerId, now) {
      const r = rooms.get(code);
      if (r) r.seen[playerId] = now;
    },
  };
}
