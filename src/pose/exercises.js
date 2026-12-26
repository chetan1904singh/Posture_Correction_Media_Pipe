// The five exercises: how to film each one, what counts as a rep, and which form mistakes to look for.
//
// An exercise can be filmed from more than one side. Each entry in `views` has its own camera set-up and its own checks,
// because each side shows different mistakes. The first view is the default.
//
// The limits were set by filming a 3D person with exactly known form and comparing. See "Accuracy" in the README.
//
// measure(points, { side, turn, rest }) returns null when the body parts it needs are hidden, otherwise:
//   signal   the number that moves during a rep
//   metrics  the live numbers, keyed like `metrics` below
//   issues   form mistakes true in this frame
//   reach    the angle that decides whether it's a full rep, compared with `goal`
//   sides    the same angle for the left and right, where the camera can see it
//   learn    values to remember from standing at rest. They come back as `rest`, so a mistake can be measured as a
//            change from how this person stands
//   lengths  the same, for body parts that can look shorter than they are but never longer
//   spot     where the feet are. If they move, everything learned at the old spot is forgotten
import { L, clamp, degrees, distance, jointAngle, leanAngle, middle, slopeAngle, squareUp, swingAngle } from "./geometry.js";

const LEFT = { ear: 7, shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 };
const RIGHT = { ear: 8, shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 };
export const sideOf = (points, side) =>
  Object.fromEntries(Object.entries(side === "left" ? LEFT : RIGHT).map(([name, index]) => [name, points[index]]));

const torso = (points) => ({
  shoulders: middle(points[L.leftShoulder], points[L.rightShoulder]),
  hips: middle(points[L.leftHip], points[L.rightHip]),
});
const mean = (a, b) => (a + b) / 2;

const KNEE_PAST_TOES = 0.08;   // in shin lengths, about 3 cm
const DEFINITIONS = [
  {
    id: "squat",
    name: "Bodyweight squat",
    short: "Legs and glutes",
    steps: "Feet shoulder-width apart. Sit back until your thighs are level, then stand tall.",
    start: "Stand tall to begin.",
    phases: ["Lower", "Stand"],
    shallow: "Go a little deeper, until your thighs are about level.",
    views: {
      side: {
        parts: ["shoulder", "hip", "knee", "ankle", "heel", "toe"],
        turnAllowed: 35,
        camera: {
          angle: "90° to your side", height: "Hip height", distance: "2.5–3 m away", tilt: "Upright, lens level",
          fit: "Head to feet",
        },
        checks: "Depth, knees past toes, leaning forward",
        misses: "Knees falling inwards. Use the front view for that.",
        rest: 165, target: 95,
        metrics: { depth: "Thigh angle", toes: "Knee and toes", lean: "Torso lean" },
        goal: { label: "Thigh angle", start: 90, limit: 20, hint: "0° is level with the floor. Aim for 20° or less." },
        issues: {
          kneeForward: ["Knees past your toes", "Sit your hips back so your knees stay behind your toes."],
          torsoLean: ["Torso leaning forward", "Lift your chest, you're leaning far forward."],
        },
        measure(points, { side, turn }) {
          const s = sideOf(squareUp(points, turn), side);
          const knee = jointAngle(s.hip, s.knee, s.ankle);
          const shin = distance(s.knee, s.ankle);
          if (knee == null || !shin) return null;
          const facing = Math.sign(s.toe.x - s.heel.x) || 1;
          const pastToes = ((s.knee.x - s.toe.x) * facing) / shin;
          // Only leaning forwards counts, not standing tall with your chest up.
          const lean = Math.max(0, leanAngle(s.hip, s.shoulder) * facing);
          // 90 = standing, 0 = thigh level with the floor. Doesn't depend on how far away the camera is.
          const thigh = degrees(Math.asin(clamp((s.knee.y - s.hip.y) / (distance(s.hip, s.knee) || 1), -1, 1)));
          const forward = pastToes > KNEE_PAST_TOES;
          return {
            signal: knee, reach: Math.max(0, thigh),
            metrics: { depth: Math.max(0, thigh), toes: forward ? "Past" : pastToes > -0.03 ? "Level" : "Behind", lean },
            issues: { kneeForward: forward, torsoLean: lean > 48 },
          };
        },
      },
      front: {
        parts: ["shoulder", "hip", "knee", "ankle"],
        turnAllowed: 30,
        camera: {
          angle: "0°, straight in front", height: "Hip height", distance: "2.5–3 m away", tilt: "Upright, lens level",
          fit: "Head to feet",
        },
        checks: "Depth, knees falling inwards, leaning sideways",
        misses: "Knees past toes and leaning forward. Use the side view for those.",
        rest: 0.98, target: 0.78,
        metrics: { depth: "Thigh angle", knees: "Knees", lean: "Side lean" },
        goal: { label: "Thigh angle", start: 90, limit: 20, hint: "0° is level with the floor. Aim for 20° or less." },
        issues: {
          kneesIn: ["Knees falling inwards", "Push your knees out, in line with your toes."],
          sideLean: ["Leaning sideways", "Keep your weight even on both feet."],
        },
        measure(points, { rest }) {
          const { shoulders, hips } = torso(points);
          const ankles = middle(points[L.leftAnkle], points[L.rightAnkle]);
          const legs = ankles.y - hips.y;
          if (legs <= 0) return null;
          // Hip height compared with standing: 1 = standing, about 0.6 = thighs level. The knees aren't used for depth,
          // because seen from the front they're easily hidden by loose trousers.
          const height = legs / (rest.legs ?? legs);
          const thigh = degrees(Math.asin(clamp((height - 0.6) / 0.4, 0, 1)));
          const feet = Math.abs(points[L.leftAnkle].x - points[L.rightAnkle].x);
          const gap = Math.abs(points[L.leftKnee].x - points[L.rightKnee].x) / (feet || 1);
          // With the feet almost together the knees have nowhere to fall.
          const kneesIn = feet > legs * 0.17 && height < 0.88 && gap < 0.72;
          const lean = Math.abs(leanAngle(hips, shoulders));
          return {
            signal: height, reach: thigh, lengths: { legs }, spot: { ...ankles, size: rest.legs ?? legs },
            metrics: { depth: thigh, knees: kneesIn ? "Inwards" : "In line", lean },
            issues: { kneesIn, sideLean: lean > 18 },
          };
        },
      },
    },
  },
  {
    id: "bicepCurl",
    name: "Bicep curl",
    short: "Front of the arms",
    phases: ["Curl", "Lower"],
    shallow: "Curl higher, bringing your hand close to your shoulder.",
    rest: 150, target: 60,
    goal: { label: "Elbow angle", start: 165, limit: 70, hint: "Smaller means a higher curl. Aim for 70° or less." },
    views: {
      side: {
        parts: ["shoulder", "elbow", "wrist", "hip"],
        turnAllowed: 45,
        camera: {
          angle: "90° to your side", height: "Chest height", distance: "1.5–2 m away", tilt: "Upright, lens level",
          fit: "Head to hips, with elbow room",
        },
        checks: "Range, elbow drifting forward, body swing",
        misses: "Your other arm, and elbows flaring out. Use the front view for those.",
        steps: "Elbow by your ribs. Curl your hand to your shoulder, then lower it all the way.",
        start: "Let your arm hang straight to begin.",
        metrics: { elbow: "Elbow angle", upperArm: "Elbow drift", swing: "Body swing" },
        issues: {
          elbowDrift: ["Elbow drifting", "Keep your elbow beside your ribs."],
          bodySwing: ["Swinging your body", "Stand still and let your arm do the work."],
        },
        measure(points, { side, rest }) {
          const s = sideOf(points, side);
          const elbow = jointAngle(s.shoulder, s.elbow, s.wrist);
          const upperArm = jointAngle(s.hip, s.shoulder, s.elbow);
          if (elbow == null || upperArm == null) return null;
          const lean = leanAngle(s.hip, s.shoulder);
          const swing = Math.abs(lean - (rest.lean ?? lean));
          return {
            signal: elbow, reach: elbow, sides: { [side]: elbow }, learn: { lean },
            metrics: { elbow, upperArm, swing },
            issues: { elbowDrift: upperArm > 30, bodySwing: swing > 10 },
          };
        },
      },
      front: {
        parts: ["shoulder", "elbow", "wrist", "hip"],
        turnAllowed: 40,
        camera: {
          angle: "0°, straight in front", height: "Chest height", distance: "2–2.5 m away", tilt: "Upright, lens level",
          fit: "Head to hips, with elbow room",
        },
        checks: "Range of both arms, uneven arms, elbows flaring out, leaning sideways",
        misses: "Elbows drifting forward and body swing. Use the side view for those.",
        rest: 150, target: 80,
        steps: "Elbows by your ribs. Curl both hands to your shoulders together, then lower them all the way.",
        start: "Let both arms hang straight to begin.",
        metrics: { elbow: "Elbow angle", even: "Left/right gap", flare: "Elbow flare" },
        issues: {
          uneven: ["Arms uneven", "Curl both hands up together."],
          elbowsOut: ["Elbows flaring out", "Tuck your elbows in by your ribs."],
          sideLean: ["Leaning sideways", "Stand tall and keep your weight centred."],
        },
        measure(points, { rest }) {
          const [l, r] = [sideOf(points, "left"), sideOf(points, "right")];
          const { shoulders, hips } = torso(points);
          const size = distance(shoulders, hips);
          if (!size) return null;
          const forearm = Math.max(distance(l.elbow, l.wrist), distance(r.elbow, r.wrist)) / size;
          const length = (rest.forearm ?? forearm) * size;
          const [left, right] = [l, r].map((arm) => 180 - swingAngle(arm.elbow, arm.wrist, length));
          const flare = Math.max(...[l, r].map((arm) => Math.abs(leanAngle(arm.elbow, arm.shoulder))));
          const lean = Math.abs(leanAngle(hips, shoulders));
          const elbow = Math.max(left, right);
          // Near your shoulder small differences can't be seen, and both arms have done the work by then anyway.
          const gap = Math.abs(Math.max(left, 50) - Math.max(right, 50));
          return {
            signal: mean(left, right), reach: elbow, sides: { left, right }, lengths: { forearm },
            metrics: { elbow, even: gap, flare },
            issues: { uneven: gap > 30, elbowsOut: flare > 25, sideLean: lean > 12 },
          };
        },
      },
    },
  },
  {
    id: "lateralRaise",
    name: "Side arm raise",
    short: "Shoulders",
    parts: ["shoulder", "elbow", "wrist", "hip"],
    camera: {
      angle: "0°, straight in front", height: "Chest height", distance: "2–2.5 m away", tilt: "Upright, lens level",
      fit: "Head to hips, arms spread wide",
    },
    checks: "Range, arms too high, uneven arms, bent elbows",
    misses: "Leaning back or swinging.",
    steps: "Arms by your sides. Lift both out to shoulder height, then lower slowly.",
    start: "Rest your arms by your sides to begin.",
    rest: 22, target: 82,
    metrics: { lift: "Arm lift", even: "Left/right gap", elbow: "Elbow angle" },
    goal: { label: "Arm lift", start: 10, limit: 72, hint: "90° is shoulder height. Aim for 72° or more with both arms." },
    phases: ["Lift", "Lower"],
    shallow: "Lift a little higher, up to shoulder height.",
    issues: {
      tooHigh: ["Arms too high", "Stop at shoulder height."],
      uneven: ["Arms uneven", "Lift both arms to the same height."],
      bentArms: ["Elbows bending", "Keep your arms long, with only a soft bend."],
    },
    measure(points) {
      const [l, r] = [sideOf(points, "left"), sideOf(points, "right")];
      const left = jointAngle(l.hip, l.shoulder, l.elbow);
      const right = jointAngle(r.hip, r.shoulder, r.elbow);
      const elbow = Math.min(
        jointAngle(l.shoulder, l.elbow, l.wrist) ?? 180, jointAngle(r.shoulder, r.elbow, r.wrist) ?? 180);
      if (left == null || right == null) return null;
      const lift = mean(left, right);
      const even = Math.abs(left - right);
      return {
        signal: lift, reach: Math.min(left, right), sides: { left, right },
        metrics: { lift, even, elbow },
        issues: { tooHigh: lift > 112, uneven: even > 15, bentArms: lift > 40 && elbow < 130 },
      };
    },
  },
  {
    id: "overheadPress",
    name: "Overhead press",
    short: "Shoulders and arms",
    parts: ["shoulder", "elbow", "wrist", "hip"],
    camera: {
      angle: "0°, straight in front", height: "Chest height", distance: "2–2.5 m away", tilt: "Upright, lens level",
      fit: "Hips up to raised hands",
    },
    checks: "Range, uneven hands, leaning sideways",
    misses: "Arching your back.",
    steps: "Hands at your shoulders. Press both straight up, then bring them back down.",
    start: "Bring your hands to your shoulders to begin.",
    rest: 0.25, target: 0.85,
    metrics: { elbow: "Elbow angle", even: "Left/right gap", lean: "Side lean" },
    goal: { label: "Elbow angle", start: 60, limit: 145, hint: "180° is a straight arm. Aim for 145° or more at the top." },
    phases: ["Press", "Lower"],
    shallow: "Press all the way up until your arms are straight.",
    issues: {
      uneven: ["Hands uneven", "Press both hands up together."],
      sideLean: ["Leaning sideways", "Stand tall and keep your weight centred."],
    },
    measure(points) {
      const [l, r] = [sideOf(points, "left"), sideOf(points, "right")];
      const { shoulders, hips } = torso(points);
      const size = distance(shoulders, hips);
      const elbows = [jointAngle(l.shoulder, l.elbow, l.wrist), jointAngle(r.shoulder, r.elbow, r.wrist)];
      if (!size || elbows.includes(null)) return null;
      // Hand height above the shoulder, measured in torso lengths so distance to the camera doesn't matter.
      const left = (l.shoulder.y - l.wrist.y) / size;
      const right = (r.shoulder.y - r.wrist.y) / size;
      const lean = Math.abs(leanAngle(hips, shoulders));
      const gap = Math.abs(slopeAngle(l.wrist, r.wrist) - slopeAngle(l.shoulder, r.shoulder));
      return {
        signal: mean(left, right), reach: Math.min(...elbows), sides: { left: elbows[0], right: elbows[1] },
        metrics: { elbow: Math.min(...elbows), even: gap, lean },
        issues: { uneven: mean(left, right) > 0.2 && Math.abs(left - right) > 0.22, sideLean: lean > 12 },
      };
    },
  },
  {
    id: "kneeRaise",
    name: "Standing knee raise",
    short: "Hips, core and balance",
    parts: ["shoulder", "hip", "knee", "ankle"],
    camera: {
      angle: "0°, straight in front", height: "Hip height", distance: "2.5–3 m away", tilt: "Upright, lens level",
      fit: "Head to feet",
    },
    checks: "Knee height, leaning sideways",
    misses: "Leaning back.",
    steps: "Stand tall and lift one knee to hip height. Lower it, then switch legs.",
    start: "Stand on both feet to begin.",
    rest: 25, target: 78,
    metrics: { lift: "Knee lift", leg: "Leg", lean: "Side lean" },
    goal: { label: "Knee lift", start: 0, limit: 62, hint: "90° is hip height. Aim for 62° or more." },
    phases: ["Lift", "Lower"],
    shallow: "Lift your knee higher, up to hip height.",
    issues: { sideLean: ["Leaning sideways", "Stay tall instead of leaning to one side."] },
    measure(points) {
      const { shoulders, hips } = torso(points);
      const [l, r] = [sideOf(points, "left"), sideOf(points, "right")];
      const lifted = l.ankle.y + l.knee.y < r.ankle.y + r.knee.y ? "left" : "right";
      const [up, down] = lifted === "left" ? [l, r] : [r, l];
      const thigh = down.knee.y - down.hip.y;
      const shin = down.ankle.y - down.knee.y;
      if (thigh <= 0 || shin <= 0) return null;
      // The foot under a lifted knee rises just as far, and loose trousers don't hide it. The limit is for a heel kicked
      // up behind you: the foot rises then, but the knee doesn't.
      const byKnee = swingAngle(up.hip, up.knee, thigh);
      const byFoot = swingAngle(up.hip, up.ankle, thigh, shin);
      const lift = Math.max(byKnee, Math.min(byFoot, byKnee + 50));
      const lean = Math.abs(leanAngle(hips, shoulders));
      return {
        signal: lift, reach: lift, sides: { [lifted]: lift },
        metrics: { lift, leg: lift < 30 ? "—" : lifted === "left" ? "Left" : "Right", lean },
        issues: { sideLean: lean > 10 },
      };
    },
  },
];

/** For some goals a smaller angle is better (a deeper squat), for others a bigger one (a higher arm). */
export const better = ({ start, limit }, a, b) => (limit < start ? a < b : a > b);
export const reached = (goal, value) => value === goal.limit || better(goal, value, goal.limit);

/** One exercise as seen from one side. Without `view`, its usual one. */
function inView({ views, ...exercise }, view) {
  const names = views ? Object.keys(views) : ["front"];
  const chosen = names.includes(view) ? view : names[0];
  return {
    turnAllowed: 45, ...exercise, ...views?.[chosen], view: chosen, viewNames: names,
    // Each view has its own checks, so their scores are kept apart in the history.
    historyId: chosen === names[0] ? exercise.id : `${exercise.id}-${chosen}`,
  };
}

export const EXERCISES = DEFINITIONS.map((exercise) => inView(exercise));
export const exerciseById = (id, view) => inView(DEFINITIONS.find((exercise) => exercise.id === id), view);

/** `needed` is how sure MediaPipe must be about every body part, from 0 to 1. */
export function partsVisible(exercise, points, side, needed = 0.5) {
  const sides = exercise.view === "side" ? [side] : ["left", "right"];
  return sides.every((name) => {
    const s = sideOf(points, name);
    return exercise.parts.every((part) => s[part].visibility >= needed);
  });
}
