// How long to wait before reconnect attempt N (1-based).
// 5 s, 15 s, 45 s, 2 min, 5 min, then every 15 min.
export const DEFAULT_SCHEDULE_MS = [5_000, 15_000, 45_000, 120_000, 300_000, 900_000];

export function backoffDelay(attempt, schedule = DEFAULT_SCHEDULE_MS) {
  if (!Number.isInteger(attempt) || attempt < 1) return schedule[0];
  return schedule[Math.min(attempt, schedule.length) - 1];
}
