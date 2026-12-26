import { Smoother, Steady, ViewCheck, clamp, distance } from "./geometry.js";
import { better, partsVisible, reached, sideOf } from "./exercises.js";

const START = 0.3;       // a rep starts once 30% of the movement is done
const END = 0.15;        // and ends once you're back within 15% of the start
const MIN_PEAK = 0.45;   // less than this is a fidget, not a rep
const NEAR_TOP = 0.7;    // only here does an angle count towards a full rep
const MIN_REP_MS = 500;
const LOST_MS = 600;     // a few hidden frames don't cancel a rep
const GAP_MS = 700;      // after a longer gap (hidden, or the device froze), the rep under way can't be judged fairly
const SETTLE_MS = 200;   // so stand in the start position for this long first

/** Turns frames into reps and form mistakes for one exercise. */
export class RepTracker {
  constructor(exercise) {
    this.exercise = exercise;
    this.view = new ViewCheck(exercise.view, exercise.turnAllowed);
    this.smoothers = {};
    this.reset();
  }

  reset() {
    this.view.reset();
    this.reps = 0;
    this.goodReps = 0;
    this.repIssues = {};
    this.side = null;
    this.ready = false;
    this.rep = null;
    this.message = "";
    this.lastSeen = null;
    this.last = null;
    this.settledAt = null;
    this.spot = null;
    this.moving = new Steady(300);
    this.forgetRest();
    this.smoothers = {};
    this.steady = Object.fromEntries(Object.keys(this.exercise.issues).map((name) => [name, new Steady(250)]));
  }

  forgetRest() {
    this.resting = {};
    this.restingSince = null;
    this.rep = null;
    this.ready = false;
  }

  smooth(name, value, now) {
    if (typeof value !== "number") return value;
    this.smoothers[name] ??= new Smoother(name === "signal" && Math.abs(this.exercise.target) < 2 ? { beta: 4 } : {});
    return this.smoothers[name].next(value, now);
  }

  /** Side-on, measure the arm and leg nearest the camera, and don't swap in the middle of a rep. */
  chooseSide(points) {
    const score = (name) => {
      const s = sideOf(points, name);
      return this.exercise.parts.reduce((sum, part) => sum + s[part].visibility, 0) / this.exercise.parts.length;
    };
    const [left, right] = [score("left"), score("right")];
    if (!this.side) this.side = left >= right ? "left" : "right";
    else if (!this.rep && Math.abs(left - right) > 0.15) this.side = left > right ? "left" : "right";
  }

  /** `turn` is from bodyTurn(). Returns what the screen needs, plus `rep` on the frame a rep completes. */
  next(points, turn, now) {
    if (!points) return this.lost("hidden", now);
    if (this.exercise.view === "side") this.chooseSide(points);
    // Once you're being tracked, a hand or foot that's a little harder to see doesn't interrupt.
    if (!partsVisible(this.exercise, points, this.side, this.last ? 0.3 : 0.5)) return this.lost("hidden", now);
    // Moving arms and legs can upset the turn estimate, so only a lasting change interrupts a rep.
    if (!this.view.next(turn, now)) return this.lost("view", now);
    const raw = this.exercise.measure(points, { side: this.side, turn: this.view.turn, rest: this.resting });
    if (!raw) return this.lost("hidden", now);

    if (this.walkedAway(raw, now)) {
      this.forgetRest();
      return this.next(points, turn, now);
    }

    if (this.lastSeen != null && now - this.lastSeen > GAP_MS) {
      this.ready = false;
      this.rep = null;
    }
    this.lastSeen = now;
    const { rest, target } = this.exercise;
    const signal = this.smooth("signal", raw.signal, now);
    const progress = clamp((signal - rest) / (target - rest), 0, 2);
    const metrics = Object.fromEntries(
      Object.entries(raw.metrics).map(([name, value]) => [name, this.smooth(name, value, now)]));

    if (progress < END) {
      this.settledAt ??= now;
      if (now - this.settledAt >= SETTLE_MS) this.ready = true;
      if (!this.rep) this.restedAt = now;
    } else {
      this.settledAt = null;
    }
    if (this.ready && !this.rep && progress > START) {
      this.rep = { startedAt: now, movedAt: this.restedAt ?? now, peak: 0, full: false, issues: new Set(), path: [], best: null, sides: {} };
      this.message = "";
    }

    this.learnRest(raw, progress, now);

    const issues = Object.keys(this.steady).filter((name) =>
      this.steady[name].next(Boolean(this.rep && raw.issues[name]), now));

    let finished = null;
    if (this.rep) {
      this.recordFrame(raw, progress, now);
      issues.forEach((name) => this.rep.issues.add(name));
      if (progress < END) finished = this.finishRep(now);
    }

    this.last = {
      state: "tracking", progress: clamp(progress, 0, 1), metrics, issues, reps: this.reps, goodReps: this.goodReps,
      inRep: Boolean(this.rep), full: Boolean(this.rep?.full),
      feedback: this.feedback(issues, progress), rep: finished,
    };
    return this.last;
  }

  /** Learns how this person stands: quickly at first, then slowly, and never in the middle of a rep. */
  learnRest({ learn = {}, lengths = {} }, progress, now) {
    if (this.rep || progress >= END) return;
    this.restingSince ??= now;
    const weight = now - this.restingSince < 1000 ? 0.2 : 0.04;
    for (const [name, value] of Object.entries({ ...learn, ...lengths })) {
      const old = this.resting[name] ?? value;
      this.resting[name] = old + (name in lengths && value > old * 1.02 ? 0.2 : weight) * (value - old);
    }
  }

  /** True once the feet have clearly moved to a new place, so sizes learned at the old one no longer fit. */
  walkedAway({ spot }, now) {
    if (!spot) return false;
    this.spot ??= spot;
    const moved = this.moving.next(distance(spot, this.spot) > 0.15 * spot.size, now);
    if (!moved) return false;
    this.spot = spot;
    this.moving.reset();
    return true;
  }

  /** Remembers the furthest point of the rep, for each side, and how it moved over time. */
  recordFrame({ reach, sides = {} }, progress, now) {
    const { rep, exercise: { goal } } = this;
    const nearTop = progress > NEAR_TOP;
    if (nearTop && !rep.nearTop) Object.assign(rep, { nearTop: true, best: null, sides: {} });
    if (nearTop || (!rep.nearTop && progress > rep.peak)) {
      if (rep.best == null || better(goal, reach, rep.best)) rep.best = reach;
      for (const [side, value] of Object.entries(sides)) {
        if (rep.sides[side] == null || better(goal, value, rep.sides[side])) rep.sides[side] = value;
      }
    }
    rep.peak = Math.max(rep.peak, progress);
    rep.full ||= nearTop && reached(goal, reach);
    rep.path.push([now, progress]);
  }

  finishRep(now) {
    const { startedAt, movedAt, peak, full, issues, path, best, sides } = this.rep;
    this.rep = null;
    if (peak < MIN_PEAK) {
      this.message = `Not counted. ${this.exercise.shallow}`;
      return null;
    }
    if (now - startedAt < MIN_REP_MS) {
      this.message = "Too fast to count. Slow down.";
      return null;
    }
    const problems = [...issues];
    if (!full) problems.push("range");
    const good = !problems.length;
    this.reps += 1;
    if (good) this.goodReps += 1;
    for (const name of problems) this.repIssues[name] = (this.repIssues[name] ?? 0) + 1;
    this.message = good ? "Good rep!" : full ? this.exercise.issues[problems[0]][1] : this.exercise.shallow;
    // The turning point is the middle of the time spent within 10% of the peak, so a pause is shared by both halves.
    const top = path.filter(([, progress]) => progress >= peak * 0.9);
    const turn = (top[0][0] + top.at(-1)[0]) / 2;
    return {
      good, problems, reach: best, sides,
      times: { first: turn - movedAt, second: now - turn, total: now - movedAt },
    };
  }

  feedback(issues, progress) {
    if (issues.length) return this.exercise.issues[issues[0]][1];
    if (this.rep?.full) return "That's the full range. Return with control.";
    if (this.rep) return progress > 0.6 ? "Nearly there, keep going." : "Good, keep moving with control.";
    if (this.message) return this.message;
    return this.ready ? "Ready. Start your first rep." : this.exercise.start;
  }

  lost(state, now) {
    if (this.last && this.lastSeen != null && now - this.lastSeen < LOST_MS) return { ...this.last, rep: null };
    if (this.rep) this.ready = false;
    this.settledAt = null;
    this.rep = null;
    this.last = null;
    Object.values(this.steady).forEach((steady) => steady.reset());
    return {
      state, progress: 0, metrics: {}, issues: [], reps: this.reps, goodReps: this.goodReps, inRep: false, full: false,
      rep: null,
      feedback: state === "view"
        ? this.exercise.view === "side" ? "Turn side-on to the camera." : "Turn to face the camera."
        : `Step back so the camera can see you: ${this.exercise.camera.fit.toLowerCase()}.`,
    };
  }
}
