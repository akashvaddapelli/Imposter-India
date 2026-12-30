import { describe, expect, it } from 'vitest';
import { handle, type Reply } from './handler';
import { memoryStore } from './memoryStore';
import { words } from '../data/words';
import { freshPool } from '../lib/game';
import type { RoomView } from './engine';

type Phone = { token: string; view: RoomView };
const data = (r: Reply) => r.body as unknown as Phone & { error?: string };

async function room(names: string[], imposters = 1) {
  const store = memoryStore();
  const host = data(await handle(store, { op: 'create', name: names[0] }));
  const code = host.view.code;
  const phones = [host];
  for (const name of names.slice(1)) phones.push(data(await handle(store, { op: 'join', code, name })));
  const act = async (i: number, action: object) => data(await handle(store, { op: 'action', code, token: phones[i].token, action }));
  const see = async (i: number) => data(await handle(store, { op: 'poll', code, token: phones[i].token })).view;
  await act(0, { type: 'settings', settings: { imposters } });
  await act(0, { type: 'start' });
  const views = await Promise.all(phones.map((_, i) => see(i)));
  const imposterIdx = views.flatMap((v, i) => (v.card?.imposter ? [i] : []));
  const ids = views.map(v => v.you);
  const word = views.find(v => v.card && !v.card.imposter)!.card!.word!;
  return { store, code, phones, act, see, views, imposterIdx, ids, word };
}

/** Everyone votes for player `target`; the target votes for somebody else. */
async function voteOut(r: Awaited<ReturnType<typeof room>>, target: number) {
  await r.act(0, { type: 'openVoting' });
  for (let i = 0; i < r.phones.length; i++) await r.act(i, { type: 'vote', targetId: r.ids[i === target ? (target + 1) % r.ids.length : target] });
}

describe('online room', () => {
  it('never sends the word or the imposter list to an imposter', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena']);
    expect(r.imposterIdx).toHaveLength(1);
    const view = await r.see(r.imposterIdx[0]);
    expect(view.card).toEqual({ imposter: true });
    expect(view.result).toBeNull();
    expect(JSON.stringify(view)).not.toContain(`"${r.word}"`);
    expect(JSON.stringify(view)).not.toContain('token');
  });

  it('lets a caught imposter win by guessing the word', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena']);
    const bad = r.imposterIdx[0];
    await voteOut(r, bad);
    expect((await r.see(0)).phase).toBe('guess');
    await r.act(bad, { type: 'guess', text: r.word.toUpperCase() });
    const view = await r.see(0);
    expect(view.result?.guess?.right).toBe(true);
    expect(view.players[bad].score).toBe(2);
  });

  it('rewards the group when the guess is wrong and keeps scores across rounds', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena']);
    const bad = r.imposterIdx[0];
    await voteOut(r, bad);
    await r.act(bad, { type: 'guess', text: 'zzzz' });
    const good = (bad + 1) % 3;
    expect((await r.see(0)).players[good].score).toBe(3);
    await r.act(0, { type: 'start' });
    const next = await r.see(0);
    expect(next.round).toBe(2);
    expect(next.players[good].score).toBe(3);
  });

  it('gives an escaping imposter points', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena', 'Kiran']);
    const bad = r.imposterIdx[0];
    await voteOut(r, (bad + 1) % 4);
    const view = await r.see(0);
    expect(view.phase).toBe('result');
    expect(view.players[bad].score).toBe(3);
  });

  it('supports two imposters with five players', async () => {
    const r = await room(['A', 'B', 'C', 'D', 'E'], 2);
    expect(r.imposterIdx).toHaveLength(2);
  });

  it('keeps every vote when all phones vote at the same moment', async () => {
    const r = await room(['A', 'B', 'C', 'D', 'E']);
    await r.act(0, { type: 'openVoting' });
    await Promise.all(r.ids.map((_, i) => r.act(i, { type: 'vote', targetId: r.ids[(i + 1) % 5] })));
    const view = await r.see(0);
    expect(view.phase).toBe('result');
    expect(Object.keys(view.result!.votes)).toHaveLength(5);
  });

  it('rejects host-only actions and self votes, and hands over the host on leave', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena', 'Kiran']);
    expect((await r.act(1, { type: 'openVoting' })).error).toMatch(/host/);
    await r.act(0, { type: 'openVoting' });
    expect((await r.act(1, { type: 'vote', targetId: r.ids[1] })).error).toMatch(/another/);
    await r.act(0, { type: 'leave' });
    expect((await r.see(1)).hostId).toBe(r.ids[1]);
  });
});

describe('card status and word choice', () => {
  it('tells everyone who has opened their card, and resets it next round', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena']);
    await r.act(1, { type: 'seen' });
    expect((await r.see(0)).players.map(p => p.seen)).toEqual([false, true, false]);
    await r.act(0, { type: 'lobby' });
    await r.act(0, { type: 'start' });
    expect((await r.see(0)).players.some(p => p.seen)).toBe(false);
  });
  it('does not repeat a word, and gives every category a turn', () => {
    const pool = words.filter(w => w.category === 'food' || w.category === 'gods');
    const used: string[] = [];
    for (let i = 0; i < 30; i++) used.push(freshPool(pool, used, () => 0)[0].id);
    expect(new Set(used).size).toBe(30);
    expect(freshPool(pool, [], () => 0.99).every(w => w.category === freshPool(pool, [], () => 0.99)[0].category)).toBe(true);
  });
});

describe('counting the votes', () => {
  it('refuses until everyone has voted, naming who is missing', async () => {
    const r = await room(['Asha', 'Ravi', 'Meena']);
    await r.act(0, { type: 'openVoting' });
    expect((await r.act(0, { type: 'closeVoting' })).error).toBe('Voting is not complete. Waiting for Asha, Ravi, Meena.');
    await r.act(0, { type: 'vote', targetId: r.ids[1] });
    await r.act(1, { type: 'vote', targetId: r.ids[0] });
    expect((await r.act(0, { type: 'closeVoting' })).error).toContain('Waiting for Meena.');
    expect((await r.see(0)).phase).toBe('voting');
    await r.act(2, { type: 'vote', targetId: r.ids[0] });
    expect((await r.see(0)).phase).not.toBe('voting');
  });
});
