// One finished workout. The Analytics screen will read these later.
export type WorkoutSession = {
  exercise: string;
  repetitions: number;
  durationSeconds: number;
  startedAt: string; // ISO timestamp
  endedAt: string; // ISO timestamp
};

// Kept in memory for now so the app works offline and without a backend.
const sessions: WorkoutSession[] = [];

export async function logWorkoutSession(session: WorkoutSession): Promise<WorkoutSession> {
  sessions.push(session);

  // TODO (analytics): persist to Supabase, e.g.
  // await supabase.from("workout_sessions").insert(session);
  console.log("[workout] session logged", session);

  return session;
}

export function getLoggedSessions(): WorkoutSession[] {
  return [...sessions];
}

export function clearLoggedSessions(): void {
  sessions.length = 0;
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
