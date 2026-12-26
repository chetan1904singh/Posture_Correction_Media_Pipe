// Angle maths on MediaPipe landmarks. No DOM in here, so it can be tested with plain Node.
//
// MediaPipe gives x as a fraction of the video's WIDTH and y as a fraction of its HEIGHT. Angles are only right once
// both are in the same unit, so everything below works on points from toFrame() (unit = video height).

export const L = {
  nose: 0, leftEye: 2, rightEye: 5, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16,
  leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
  leftHeel: 29, rightHeel: 30, leftToe: 31, rightToe: 32,
};

const DEG = 180 / Math.PI;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function toFrame(landmarks, aspect) {
  return landmarks.map((p) => ({ x: p.x * aspect, y: p.y, visibility: seenScore(p) }));
}

/** MediaPipe also guesses points outside the picture. Those guesses are not measurements, so they score 0. */
function seenScore(p) {
  const margin = 0.02;
  const inside = p.x >= -margin && p.x <= 1 + margin && p.y >= -margin && p.y <= 1 + margin;
  return inside ? p.visibility ?? 1 : 0;
}

export const seen = (...points) => points.every((p) => p && p.visibility >= 0.5);
export const degrees = (radians) => radians * DEG;
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const middle = (a, b) => ({
  x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, visibility: Math.min(a.visibility, b.visibility),
});

/** Inside angle at `vertex`: 180 = straight. */
export function jointAngle(a, vertex, c) {
  const lengths = distance(a, vertex) * distance(c, vertex);
  if (!lengths) return null;
  const dot = (a.x - vertex.x) * (c.x - vertex.x) + (a.y - vertex.y) * (c.y - vertex.y);
  return Math.acos(clamp(dot / lengths, -1, 1)) * DEG;
}

/** Lean of the line going up from `low` to `high`: 0 = upright, positive = towards the right of the picture. */
export const leanAngle = (low, high) => Math.atan2(high.x - low.x, low.y - high.y) * DEG;

/** Slope of a line in the picture, from -90 to 90, whichever way round its ends are. */
export function slopeAngle(a, b) {
  let angle = Math.atan2(b.y - a.y, b.x - a.x) * DEG;
  if (angle > 90) angle -= 180;
  if (angle <= -90) angle += 180;
  return angle;
}

/** How far the shoulders are turned from the camera: 0 = facing it, 90 = side-on. Uses MediaPipe's 3D landmarks. */
export function bodyTurn(world) {
  const a = world?.[L.leftShoulder];
  const b = world?.[L.rightShoulder];
  if (!a || !b) return null;
  return Math.atan2(Math.abs(a.z - b.z), Math.abs(a.x - b.x)) * DEG;
}

/** Undoes the squashing you get when someone isn't quite side-on, so their angles read as if they were. */
export function squareUp(points, turn) {
  const stretch = 1 / Math.sin(clamp(turn, 50, 90) / DEG);
  return points.map((p) => ({ ...p, x: p.x * stretch }));
}

/**
 * Seen from the front, how far a thigh or forearm has swung up towards the camera: 0 = hanging, 90 = level, 180 = up.
 *
 * A limb coming towards the camera looks shorter, but it's also closer, so it looks bigger and further from the middle
 * of the picture. This finds the angle that explains both. `below` is whatever hangs straight down from the limb's end,
 * such as the shin under a lifted knee. Assumes a level camera with an ordinary lens (about 53° from top to bottom).
 */
export function swingAngle(joint, end, length, below = 0) {
  if (!length) return null;
  const hanging = joint.y - 0.5 + length + below;
  const seenAt = end.y - 0.5;
  // Up to this angle, coming closer hides the lift completely.
  const blind = Math.max(0, 2 * Math.atan(hanging));
  let [low, high] = [blind, Math.PI];
  for (let i = 0; i < 20; i += 1) {
    const angle = (low + high) / 2;
    const y = (joint.y - 0.5 + length * Math.cos(angle) + below) / (1 - length * Math.sin(angle));
    if (y > seenAt) low = angle;
    else high = angle;
  }
  const angle = (low + high) / 2;
  const level = Math.PI / 2;
  return (angle < level ? ((angle - blind) / (level - blind)) * level : angle) * DEG;
}

/**
 * One Euro filter: steady when you hold still, quick when you move, so numbers don't flicker and reps don't lag.
 * https://gery.casiez.net/1euro/
 */
export class Smoother {
  constructor({ minCutoff = 1.5, beta = 0.05, maxGapMs = 700 } = {}) {
    Object.assign(this, { minCutoff, beta, maxGapMs });
    this.reset();
  }

  reset() {
    this.value = null;
    this.speed = 0;
    this.at = null;
  }

  next(value, now) {
    if (this.value == null || now - this.at > this.maxGapMs) {
      this.value = value;
      this.speed = 0;
      this.at = now;
      return value;
    }
    const dt = Math.max(1, now - this.at) / 1000;
    const weight = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    this.speed += weight(1) * ((value - this.value) / dt - this.speed);
    this.value += weight(this.minCutoff + this.beta * Math.abs(this.speed)) * (value - this.value);
    this.at = now;
    return this.value;
  }
}

const JUMP = 0.15;         // no joint really moves this far (in picture heights) between two frames
const JUMP_FRAMES = 2;

/** Steadies all the body points before anything is measured, and ignores a point that jumps away for a frame or two. */
export class PointSmoother {
  constructor() { this.reset(); }

  reset() {
    this.tracks = [];
    this.at = null;
  }

  next(points, now) {
    if (!points) return null;
    if (this.at != null && now - this.at > 500) this.reset();
    const fade = this.at == null ? 1 : 1 - Math.exp(-(now - this.at) / 120);
    this.at = now;
    return points.map((p, i) => {
      const track = (this.tracks[i] ??= {
        x: new Smoother({ minCutoff: 1.6, beta: 12 }), y: new Smoother({ minCutoff: 1.6, beta: 12 }), last: p, visibility: p.visibility, jumps: 0,
      });
      const jumped = distance(p, track.last) > JUMP;
      track.jumps = jumped ? track.jumps + 1 : 0;
      if (jumped && track.jumps > JUMP_FRAMES) {
        track.x.reset();
        track.y.reset();
      }
      if (!jumped || track.jumps > JUMP_FRAMES) {
        track.last = p;
        track.jumps = 0;
      }
      track.visibility += fade * (p.visibility - track.visibility);
      return { x: track.x.next(track.last.x, now), y: track.y.next(track.last.y, now), visibility: track.visibility };
    });
  }
}

/** A yes/no that must hold for a while before it turns on, and again before it turns off. */
export class Steady {
  constructor(onMs, offMs = onMs) {
    Object.assign(this, { onMs, offMs, on: false, since: null });
  }

  reset() {
    this.on = false;
    this.since = null;
  }

  next(raw, now) {
    if (raw === this.on) {
      this.since = null;
    } else {
      this.since ??= now;
      if (now - this.since >= (raw ? this.onMs : this.offMs)) {
        this.on = raw;
        this.since = null;
      }
    }
    return this.on;
  }
}

/**
 * Checks the person is turned the way a measurement needs, with some slack so it doesn't flip at the border.
 * `allowed` is how many degrees off the ideal is still fine: large limb movements read well from a diagonal, a few
 * degrees of neck angle don't.
 */
export class ViewCheck {
  constructor(view, allowed) {
    this.view = view;
    this.allowed = allowed;
    this.smoother = new Smoother({ minCutoff: 0.8, beta: 0.01 });
    this.ok = false;
  }

  reset() {
    this.smoother.reset();
    this.ok = false;
  }

  /** The steadied turn, in degrees. */
  get turn() { return this.smoother.value ?? (this.view === "side" ? 90 : 0); }

  next(turn, now) {
    if (turn == null) return this.ok;
    const value = this.smoother.next(turn, now);
    const off = this.view === "side" ? 90 - value : value;
    this.ok = off <= this.allowed + (this.ok ? 10 : 0);
    return this.ok;
  }
}
