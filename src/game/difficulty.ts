export const DIFFICULTIES = ['recruit', 'scout', 'captain', 'marshal', 'warlord'] as const
export type Difficulty = (typeof DIFFICULTIES)[number]

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  recruit: 'Recruit · Beginner',
  scout: 'Scout · Easy',
  captain: 'Captain · Normal',
  marshal: 'Marshal · Hard',
  warlord: 'Warlord · Expert',
}

/** First-time players start on the beginner level; the lobby remembers any later choice. */
export const DEFAULT_DIFFICULTY: Difficulty = 'recruit'

export function isDifficulty(value: unknown): value is Difficulty {
  return DIFFICULTIES.some(difficulty => difficulty === value)
}
