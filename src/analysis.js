// Turns the reps of one workout into advice. No DOM in here, so it can be tested with plain Node.

// Times leave out the very start and end of a movement, so they read a little shorter than a stopwatch would.
const RUSHED_MS = 550;
const SIDE_GAP = 8;          // degrees between left and right before it's worth mentioning
const MIN_FOR_TREND = 6;     // fewer reps than this can't show tiredness

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const share = (list, test) => (list.length ? list.filter(test).length / list.length : 0);
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const cap = (word) => word[0].toUpperCase() + word.slice(1);

/** How much of the way to the goal a rep got: 100 = reached it. */
export const percentOfGoal = ({ start, limit }, reach) =>
  Math.round(Math.max(0, Math.min(100, ((reach - start) / (limit - start)) * 100)));

export function problemText(exercise, name) {
  return name === "range"
    ? { title: "Not the full range", tip: exercise.shallow }
    : { title: exercise.issues[name][0], tip: exercise.issues[name][1] };
}

export function analyse({ exercise, log, targetSets, setsDone }, elapsedMs) {
  const reps = log.map((rep) => ({
    ...rep,
    percent: percentOfGoal(exercise.goal, rep.reach),
    rushed: ["first", "second"].filter((phase) => rep.times[phase] < RUSHED_MS),
  }));
  const good = reps.filter((rep) => rep.good).length;
  const counts = {};
  reps.flatMap((rep) => rep.problems).forEach((name) => { counts[name] = (counts[name] ?? 0) + 1; });
  const mistakes = Object.entries(counts).sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count, ...problemText(exercise, name) }));
  const speed = speedOf(exercise, reps);
  const balance = balanceOf(exercise, reps);
  const tired = tirednessOf(reps);
  return {
    exercise, reps, good, elapsedMs, mistakes, speed, balance, tired, targetSets, setsDone,
    score: Math.round(share(reps, (rep) => rep.good) * 100),
    priority: reps.length ? priorityOf({ reps, mistakes, speed, balance, tired }) : null,
  };
}

function speedOf({ phases }, reps) {
  const average = Object.fromEntries(["first", "second"].map((phase) => [phase, mean(reps.map((rep) => rep.times[phase]))]));
  const rushed = reps.filter((rep) => rep.rushed.length).length;
  const inPhase = (phase) => reps.filter((rep) => rep.rushed.includes(phase)).length;
  const worst = inPhase("second") >= inPhase("first") ? phases[1] : phases[0];
  return {
    ...average, rushed,
    text: rushed
      ? `${rushed} of ${plural(reps.length, "rep")} ${rushed === 1 ? "was" : "were"} rushed, mostly in the "${worst.toLowerCase()}" part. Take about 2 seconds each way.`
      : "Steady and controlled. Nothing was rushed.",
  };
}

function balanceOf(exercise, reps) {
  if (exercise.id === "squat") {
    return {
      gap: 0,
      text: exercise.view === "side"
        ? "A side view can't compare your left and right leg."
        : "Both legs move together in a squat, so watch for knees falling inwards or leaning to one side.",
    };
  }
  const values = { left: [], right: [] };
  for (const rep of reps) {
    for (const [side, value] of Object.entries(rep.sides)) values[side].push(value);
  }
  const part = exercise.id === "kneeRaise" ? "leg" : "arm";
  const [left, right] = [values.left, values.right];
  if (left.length < 2 || right.length < 2) {
    const only = left.length > right.length ? "left" : "right";
    return {
      gap: 0,
      text: exercise.view === "side"
        ? `Only your ${only} arm was measured, the one nearest the camera. Turn around for a set to compare both.`
        : `Do at least 2 reps with each ${part} to compare them.`,
    };
  }
  const averages = { left: mean(left), right: mean(right) };
  const gap = Math.abs(averages.left - averages.right);
  const { start, limit } = exercise.goal;
  const further = (averages.left > averages.right) === (limit > start) ? "left" : "right";
  const weaker = further === "left" ? "right" : "left";
  return {
    ...averages, gap: gap >= SIDE_GAP ? gap : 0, weaker, part,
    text: gap >= SIDE_GAP
      ? `Your ${weaker} ${part} stopped about ${Math.round(gap)}° short of your ${further}. Let it set the pace.`
      : "Both sides moved about the same.",
  };
}

function tirednessOf(reps) {
  if (reps.length < MIN_FOR_TREND) {
    return { found: false, text: `Do at least ${MIN_FOR_TREND} reps to see whether your form changes as you tire.` };
  }
  const half = Math.floor(reps.length / 2);
  const [early, late] = [reps.slice(0, half), reps.slice(-half)];
  const signs = [];
  const goodDrop = share(early, (rep) => rep.good) - share(late, (rep) => rep.good);
  if (goodDrop >= 0.25) signs.push("fewer good reps");
  if (mean(early.map((rep) => rep.percent)) - mean(late.map((rep) => rep.percent)) >= 8) signs.push("less range");
  if (mean(late.map((rep) => rep.times.total)) >= mean(early.map((rep) => rep.times.total)) * 1.25) signs.push("slower reps");
  // Slowing down alone is often just better control, so it doesn't count as tiredness by itself.
  const found = signs.some((sign) => sign !== "slower reps");
  return {
    found,
    text: found
      ? `Your second half had ${signs.join(" and ")}. Try a longer rest or 2 fewer reps per set.`
      : goodDrop <= -0.25 ? "Your form got better as you went." : "Your form held up to the end.",
  };
}

/** The one thing to work on next time: the most common mistake, then speed, then balance, then tiredness. */
function priorityOf({ reps, mistakes, speed, balance, tired }) {
  if (mistakes.length) {
    const [{ title, tip, count }] = mistakes;
    return { title, tip, why: `Seen in ${count} of ${plural(reps.length, "rep")}.` };
  }
  if (speed.rushed >= Math.max(2, reps.length / 3)) return { title: "Slow down", tip: speed.text, why: "" };
  if (balance.gap) return { title: `${cap(balance.weaker)} ${balance.part} needs a little more work`, tip: balance.text, why: "" };
  if (tired.found) return { title: "Your form faded", tip: tired.text, why: "" };
  return { title: "Ready for a bit more", tip: "Every rep was good. Try 1 or 2 more reps per set next time.", why: "" };
}

export { plural, seconds };
