/** Points and the imposter's last-chance guess. Shared by pass-and-play and online rooms. */

const key = (s: string): string => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

export const POINTS = { rightVote: 1, groupWin: 2, imposterEscape: 3, imposterGuess: 2 } as const;

export function isRightGuess(guess: string, word: { name: string; aliases: string[] }): boolean {
  const g = key(guess);
  return g !== '' && [word.name, ...word.aliases].some(n => key(n) === g);
}

export type ScoreInput = {
  playerIds: string[];
  imposterIds: string[];
  votes: Record<string, string>;
  /** The group singled out every imposter. */
  caught: boolean;
  /** A caught imposter then guessed the secret word. */
  guessed: boolean;
};

/** Points earned in one round, by player id. */
export function roundPoints({ playerIds, imposterIds, votes, caught, guessed }: ScoreInput): Record<string, number> {
  const points: Record<string, number> = {};
  for (const id of playerIds) {
    if (imposterIds.includes(id)) {
      points[id] = !caught ? POINTS.imposterEscape : guessed ? POINTS.imposterGuess : 0;
    } else {
      points[id] = (imposterIds.includes(votes[id]) ? POINTS.rightVote : 0) + (caught && !guessed ? POINTS.groupWin : 0);
    }
  }
  return points;
}

export function addPoints(total: Record<string, number>, round: Record<string, number>): Record<string, number> {
  const next = { ...total };
  for (const [id, p] of Object.entries(round)) next[id] = (next[id] || 0) + p;
  return next;
}
