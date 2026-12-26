// Past workouts, kept only in this browser. Nothing is sent anywhere.
const KEY = "posture-check.workouts";
const KEEP = 100;

const valid = (w) => w && typeof w.id === "string" && [w.at, w.reps, w.good, w.score].every(Number.isFinite);

function load(storage) {
  try {
    const list = JSON.parse(storage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter(valid) : [];
  } catch {
    return [];
  }
}

/** Earlier workouts of one exercise, newest first. */
export const pastWorkouts = (id, storage = localStorage) => load(storage).filter((w) => w.id === id).sort((a, b) => b.at - a.at);

/** False when the browser won't store it, for example in some private windows. */
export function saveWorkout({ exercise, reps, good, score }, at = Date.now(), storage = localStorage) {
  try {
    const list = [...load(storage), { id: exercise.historyId, at, reps: reps.length, good, score }];
    storage.setItem(KEY, JSON.stringify(list.slice(-KEEP)));
    return true;
  } catch {
    return false;
  }
}

export function clearWorkouts(id, storage = localStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(load(storage).filter((w) => w.id !== id)));
  } catch { /* nothing stored, nothing to clear */ }
}
