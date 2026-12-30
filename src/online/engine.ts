/**
 * Server-authoritative rules for an online room. Pure: state in, new state out.
 * Phones only ever receive `viewFor`, so secrets never reach a player who shouldn't see them.
 */
import { assignRoles, freshPool, maxImposters, USED_MEMORY, resolveRound, MAX_PLAYERS, MIN_PLAYERS, type Rng } from '../lib/game.js';
import { addPoints, isRightGuess, roundPoints } from '../lib/scoring.js';
import type { Word } from '../data/types.js';

export type Phase = 'lobby' | 'clues' | 'voting' | 'guess' | 'result';
export type Settings = { categories: string[]; difficulty: 'Any' | 'Easy' | 'Medium' | 'Hard'; imposters: number };
export type Member = { id: string; token: string; name: string };
export type Clue = { playerId: string; text: string };

export type RoomState = {
  code: string;
  hostId: string;
  members: Member[];
  settings: Settings;
  phase: Phase;
  round: number;
  phaseStartedAt: number;
  /** Members dealt into the current round; later joiners watch until the next one. */
  playing: string[];
  imposterIds: string[];
  word: Word | null;
  clues: Clue[];
  votes: Record<string, string>;
  caught: boolean;
  guess: { playerId: string; text: string; right: boolean } | null;
  points: Record<string, number>;
  scores: Record<string, number>;
  /** Who has opened their card this round. */
  seen?: string[];
  /** Words already played in this room. */
  used?: string[];
};

export class GameError extends Error {}

export const MAX_NAME = 20;
export const MAX_CLUE = 80;
const MAX_CLUES = 120;

// Player text is stripped of control characters before it is shared.
const clean = (value: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

function uniqueName(members: Member[], raw: unknown): string {
  const base = clean(raw, MAX_NAME);
  if (!base) throw new GameError('Enter your name.');
  let name = base;
  for (let n = 2; members.some(m => m.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} (${n})`;
  return name;
}

export function createRoom(code: string, member: { id: string; token: string; name: unknown }, now: number): RoomState {
  return {
    code, hostId: member.id,
    members: [{ id: member.id, token: member.token, name: uniqueName([], member.name) }],
    settings: { categories: [], difficulty: 'Any', imposters: 1 },
    phase: 'lobby', round: 0, phaseStartedAt: now,
    playing: [], imposterIds: [], word: null, clues: [], votes: {}, caught: false, guess: null, points: {}, scores: {},
  };
}

export function join(state: RoomState, member: { id: string; token: string; name: unknown }): RoomState {
  if (state.members.length >= MAX_PLAYERS) throw new GameError(`This room is full (${MAX_PLAYERS} players).`);
  return { ...state, members: [...state.members, { id: member.id, token: member.token, name: uniqueName(state.members, member.name) }] };
}

export type Action =
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'start' }
  | { type: 'seen' }
  | { type: 'clue'; text: string }
  | { type: 'openVoting' }
  | { type: 'vote'; targetId: string }
  | { type: 'closeVoting' }
  | { type: 'guess'; text: string }
  | { type: 'skipGuess' }
  | { type: 'lobby' }
  | { type: 'leave' }
  | { type: 'kick'; targetId: string };

export type Context = { words: Word[]; now: number; rng?: Rng };

function deal(state: RoomState, { words, now, rng }: Context): RoomState {
  const players = state.members.map(({ id, name }) => ({ id, name }));
  if (players.length < MIN_PLAYERS) throw new GameError(`You need at least ${MIN_PLAYERS} players.`);
  const { categories, difficulty, imposters } = state.settings;
  const pool = words.filter(w => (!categories.length || categories.includes(w.category)) && (difficulty === 'Any' || w.difficulty === difficulty));
  if (!pool.length) throw new GameError('No words match these settings.');
  const dealt = assignRoles(players, freshPool(pool, state.used, rng), Math.min(imposters, maxImposters(players.length)), rng);
  return {
    ...state, phase: 'clues', round: state.round + 1, phaseStartedAt: now,
    playing: players.map(p => p.id),
    imposterIds: dealt.roles.filter(r => r.isImposter).map(r => r.playerId),
    word: dealt.word, clues: [], votes: {}, caught: false, guess: null, points: {},
    seen: [], used: [...(state.used ?? []), dealt.word.id].slice(-USED_MEMORY),
  };
}

function finish(state: RoomState, guessed: boolean, now: number): RoomState {
  const points = roundPoints({ playerIds: state.playing, imposterIds: state.imposterIds, votes: state.votes, caught: state.caught, guessed });
  return { ...state, phase: 'result', phaseStartedAt: now, points, scores: addPoints(state.scores, points) };
}

function count(state: RoomState, now: number): RoomState {
  const roles = state.playing.map(id => ({ playerId: id, isImposter: state.imposterIds.includes(id) }));
  const caught = resolveRound(state.votes, roles).groupWins;
  const next = { ...state, caught };
  return caught ? { ...next, phase: 'guess', phaseStartedAt: now } : finish(next, false, now);
}

const everyoneVoted = (s: RoomState) => s.playing.every(id => id in s.votes);

export function apply(state: RoomState, actorId: string, action: Action, ctx: Context): RoomState {
  if (!state.members.some(m => m.id === actorId)) throw new GameError('You are not in this room.');
  const host = () => { if (actorId !== state.hostId) throw new GameError('Only the host can do that.'); };
  const phase = (p: Phase) => { if (state.phase !== p) throw new GameError('The game has moved on.'); };
  const playing = () => { if (!state.playing.includes(actorId)) throw new GameError("You'll join in the next round."); };

  switch (action.type) {
    case 'settings': {
      host();
      const s = action.settings ?? {};
      return {
        ...state,
        settings: {
          categories: Array.isArray(s.categories) ? s.categories.filter(c => typeof c === 'string').slice(0, 30) : state.settings.categories,
          difficulty: ['Any', 'Easy', 'Medium', 'Hard'].includes(s.difficulty as string) ? s.difficulty! : state.settings.difficulty,
          imposters: Number.isInteger(s.imposters) ? Math.min(3, Math.max(1, s.imposters!)) : state.settings.imposters,
        },
      };
    }
    case 'start':
      host();
      if (state.phase !== 'lobby' && state.phase !== 'result') throw new GameError('A round is already running.');
      return deal(state, ctx);
    case 'seen':
      playing();
      return state.seen?.includes(actorId) ? state : { ...state, seen: [...(state.seen ?? []), actorId] };
    case 'clue': {
      phase('clues'); playing();
      const text = clean(action.text, MAX_CLUE);
      if (!text) throw new GameError('Type a clue first.');
      return { ...state, clues: [...state.clues, { playerId: actorId, text }].slice(-MAX_CLUES) };
    }
    case 'openVoting':
      host(); phase('clues');
      return { ...state, phase: 'voting', phaseStartedAt: ctx.now };
    case 'vote': {
      phase('voting'); playing();
      if (actorId in state.votes) throw new GameError('You have already voted.');
      if (action.targetId === actorId || !state.playing.includes(action.targetId)) throw new GameError('Choose another player.');
      const next = { ...state, votes: { ...state.votes, [actorId]: action.targetId } };
      return everyoneVoted(next) ? count(next, ctx.now) : next;
    }
    case 'closeVoting': {
      host(); phase('voting');
      const waiting = state.members.filter(m => state.playing.includes(m.id) && !(m.id in state.votes)).map(m => m.name);
      if (waiting.length) throw new GameError(`Voting is not complete. Waiting for ${waiting.join(', ')}.`);
      return count(state, ctx.now);
    }
    case 'guess': {
      phase('guess');
      if (!state.imposterIds.includes(actorId)) throw new GameError('Only the imposter can guess.');
      const text = clean(action.text, MAX_CLUE);
      if (!text) throw new GameError('Type your guess first.');
      const right = isRightGuess(text, state.word!);
      return finish({ ...state, guess: { playerId: actorId, text, right } }, right, ctx.now);
    }
    case 'skipGuess':
      if (!state.imposterIds.includes(actorId)) host();
      phase('guess');
      return finish(state, false, ctx.now);
    case 'lobby':
      host();
      return { ...state, phase: 'lobby', phaseStartedAt: ctx.now, playing: [], imposterIds: [], word: null, clues: [], votes: {}, guess: null, points: {} };
    case 'leave':
      return remove(state, actorId, ctx.now);
    case 'kick':
      host();
      if (action.targetId === actorId) throw new GameError("You can't remove yourself.");
      return remove(state, action.targetId, ctx.now);
    default:
      throw new GameError('Unknown action.');
  }
}

/** Drops a member; a round that can no longer be played goes back to the lobby. */
export function remove(state: RoomState, id: string, now: number): RoomState {
  const members = state.members.filter(m => m.id !== id);
  const votes = Object.fromEntries(Object.entries(state.votes).filter(([voter, target]) => voter !== id && target !== id));
  const next: RoomState = {
    ...state, members, votes,
    playing: state.playing.filter(p => p !== id),
    imposterIds: state.imposterIds.filter(p => p !== id),
    hostId: state.hostId === id ? members[0]?.id ?? '' : state.hostId,
  };
  if (!['clues', 'voting', 'guess'].includes(next.phase)) return next;
  if (next.playing.length < MIN_PLAYERS || !next.imposterIds.length) return { ...next, phase: 'lobby', phaseStartedAt: now, playing: [], imposterIds: [], word: null, votes: {} };
  if (next.phase === 'voting' && everyoneVoted(next)) return count(next, now);
  return next;
}

export type RoomView = {
  code: string; you: string; hostId: string; phase: Phase; round: number; phaseStartedAt: number; settings: Settings;
  players: { id: string; name: string; score: number; points: number; playing: boolean; voted: boolean; seen: boolean; away: boolean }[];
  clues: Clue[];
  /** Your secret card, only while you are dealt into a running round. */
  card: { imposter: boolean; word?: string; category?: string } | null;
  yourVote: string | null;
  /** Filled in once the round is over. */
  result: { word: string; category: string; imposterIds: string[]; votes: Record<string, string>; caught: boolean; guess: RoomState['guess'] } | null;
  /** Who was singled out, shown while they guess. */
  accusedIds: string[];
};

export function viewFor(state: RoomState, id: string, away: Set<string> = new Set()): RoomView {
  const live = state.phase === 'clues' || state.phase === 'voting' || state.phase === 'guess';
  const imposter = state.imposterIds.includes(id);
  return {
    code: state.code, you: id, hostId: state.hostId, phase: state.phase, round: state.round, phaseStartedAt: state.phaseStartedAt, settings: state.settings,
    players: state.members.map(m => ({
      id: m.id, name: m.name, score: state.scores[m.id] ?? 0, points: state.points[m.id] ?? 0,
      playing: state.playing.includes(m.id), voted: m.id in state.votes, seen: !!state.seen?.includes(m.id), away: away.has(m.id),
    })),
    clues: state.clues,
    card: live && state.word && state.playing.includes(id)
      ? imposter ? { imposter: true } : { imposter: false, word: state.word.name, category: state.word.category }
      : null,
    yourVote: state.votes[id] ?? null,
    result: state.phase === 'result' && state.word
      ? { word: state.word.name, category: state.word.category, imposterIds: state.imposterIds, votes: state.votes, caught: state.caught, guess: state.guess }
      : null,
    accusedIds: state.phase === 'guess' ? state.imposterIds : [],
  };
}
