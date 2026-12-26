// The moving stick figures and the "where to put the camera" drawing.
import { animate } from "motion";
import { calm } from "./motion.js";

const SIDE = {
  head: [51, 13], neck: [49, 25], hip: [49, 53], kneeA: [51, 73], footA: [49, 93], toeA: [58, 93], elbowA: [48, 40], handA: [51, 54],
};
const FRONT = {
  head: [50, 12], neck: [50, 25], hip: [50, 53], shA: [40, 27], shB: [60, 27], hipA: [44, 53], hipB: [56, 53],
  elbowA: [36, 40], elbowB: [64, 40], handA: [35, 53], handB: [65, 53], kneeA: [43, 73], kneeB: [57, 73], footA: [42, 93], footB: [58, 93],
};
const SIDE_BONES = ["neck-hip", "hip-kneeA", "kneeA-footA", "footA-toeA", "neck-elbowA", "elbowA-handA"];
const FRONT_BONES = [
  "shA-shB", "neck-hip", "hipA-hipB", "hipA-kneeA", "kneeA-footA", "hipB-kneeB", "kneeB-footB",
  "shA-elbowA", "elbowA-handA", "shB-elbowB", "elbowB-handB",
];

const FIGURES = {
  squat: {
    bones: SIDE_BONES, from: SIDE,
    to: { ...SIDE, head: [62, 36], neck: [56, 46], hip: [38, 70], kneeA: [61, 73], elbowA: [69, 49], handA: [83, 47] },
    working: ["hip-kneeA", "kneeA-footA"],
  },
  bicepCurl: {
    bones: SIDE_BONES, from: SIDE, to: { ...SIDE, elbowA: [49, 41], handA: [58, 29] },
    working: ["elbowA-handA", "neck-elbowA"], weights: ["handA"],
  },
  squatFront: {
    bones: FRONT_BONES, from: FRONT,
    to: {
      ...FRONT, head: [50, 34], neck: [50, 46], shA: [40, 48], shB: [60, 48], hip: [50, 71], hipA: [44, 71], hipB: [56, 71],
      elbowA: [35, 55], elbowB: [65, 55], handA: [41, 50], handB: [59, 50], kneeA: [35, 74], kneeB: [65, 74], footA: [38, 93], footB: [62, 93],
    },
    working: ["hipA-kneeA", "kneeA-footA", "hipB-kneeB", "kneeB-footB"],
  },
  bicepCurlFront: {
    bones: FRONT_BONES, from: FRONT, to: { ...FRONT, handA: [35, 28], handB: [65, 28] },
    working: ["elbowA-handA", "elbowB-handB"], weights: ["handA", "handB"],
  },
  lateralRaise: {
    bones: FRONT_BONES, from: FRONT, to: { ...FRONT, elbowA: [25, 27], elbowB: [75, 27], handA: [11, 28], handB: [89, 28] },
    working: ["shA-elbowA", "elbowA-handA", "shB-elbowB", "elbowB-handB"], weights: ["handA", "handB"],
  },
  overheadPress: {
    bones: FRONT_BONES, from: { ...FRONT, elbowA: [31, 37], elbowB: [69, 37], handA: [33, 22], handB: [67, 22] },
    to: { ...FRONT, elbowA: [35, 13], elbowB: [65, 13], handA: [39, -1], handB: [61, -1] },
    working: ["shA-elbowA", "elbowA-handA", "shB-elbowB", "elbowB-handB"], weights: ["handA", "handB"],
  },
  kneeRaise: {
    bones: FRONT_BONES, from: FRONT, to: { ...FRONT, kneeA: [41, 55], footA: [42, 74] }, working: ["hipA-kneeA", "kneeA-footA"],
  },
  neckSide: { bones: SIDE_BONES, from: SIDE, to: { ...SIDE, head: [62, 17] }, working: [], head: true },
  neckFront: { bones: FRONT_BONES, from: FRONT, to: { ...FRONT, head: [58, 14] }, working: [], head: true },
};

/** Puts a figure in `host` that loops through the movement. Returns a function that stops it. */
export function mountFigure(host, id, { loop = true } = {}) {
  const { bones, from, to, working, weights = [], head } = FIGURES[id];
  host.innerHTML = `<svg viewBox="0 -8 100 106" class="figure" aria-hidden="true">
    ${bones.map((bone) => `<line class="${working.includes(bone) ? "working" : ""}" data-bone="${bone}" />`).join("")}
    <circle class="${head ? "head working" : "head"}" data-joint="head" r="7.5" />
    ${weights.map((joint) => `<circle class="weight" data-joint="${joint}" r="4" />`).join("")}
  </svg>`;
  const lines = [...host.querySelectorAll("[data-bone]")].map((line) => [line, ...line.dataset.bone.split("-")]);
  const circles = [...host.querySelectorAll("[data-joint]")];
  const draw = (t) => {
    const at = (joint) => [0, 1].map((i) => from[joint][i] + (to[joint][i] - from[joint][i]) * t);
    for (const [line, a, b] of lines) {
      const [[x1, y1], [x2, y2]] = [at(a), at(b)];
      line.setAttribute("x1", x1); line.setAttribute("y1", y1); line.setAttribute("x2", x2); line.setAttribute("y2", y2);
    }
    for (const circle of circles) {
      const [cx, cy] = at(circle.dataset.joint);
      circle.setAttribute("cx", cx); circle.setAttribute("cy", cy);
    }
  };
  draw(loop ? 0 : 1);
  if (!loop || calm.matches) {
    draw(1);
    return () => {};
  }
  const animation = animate(0, 1, {
    duration: 1.1, ease: "easeInOut", repeat: Infinity, repeatType: "mirror", repeatDelay: 0.45, onUpdate: draw,
  });
  return () => animation.stop();
}

const PHONE_Y = { "Hip height": 53, "Chest height": 33, "Eye level": 13 };

/** Two small pictures: from above (which way to turn) and from the side (how high the phone goes). */
export function cameraDrawing({ view, height }) {
  const side = view === "side";
  const y = PHONE_Y[height];
  const body = SIDE_BONES.map((bone) => {
    const [a, b] = bone.split("-").map((joint) => SIDE[joint]);
    return `<line x1="${a[0] + 62}" y1="${a[1]}" x2="${b[0] + 62}" y2="${b[1]}" />`;
  }).join("");
  return `
    <figure>
      <svg viewBox="0 0 150 100" role="img" aria-label="Seen from above: the camera is ${side ? "at your side, 90 degrees from the way you face" : "straight in front of you"}">
        <path class="cone" d="M22 50 L128 14 L128 86 Z" />
        <rect class="phone" x="14" y="38" width="7" height="24" rx="2.5" />
        <g transform="translate(106 50) rotate(${side ? 0 : -90})">
          <ellipse class="body" rx="19" ry="8" />
          <circle class="face" r="8.5" />
          <path class="nose" d="M-4 -12 L0 -19 L4 -12 Z" />
        </g>
        ${side
          ? `<path class="arc" d="M84 50 A22 22 0 0 1 106 28" /><text x="76" y="28">90°</text>`
          : `<path class="arc" d="M30 50 H78" /><text x="50" y="42">0°</text>`}
      </svg>
      <figcaption>From above</figcaption>
    </figure>
    <figure>
      <svg viewBox="0 0 150 100" role="img" aria-label="Seen from the side: the camera is upright at ${height.toLowerCase()}">
        <path class="level" d="M28 ${y} H100" />
        <rect class="phone" x="17" y="${y - 11}" width="7" height="22" rx="2.5" />
        <path class="stand" d="M20.5 ${y + 11} V95 M12 95 H29" />
        <g class="person">${body}<circle cx="113" cy="13" r="7" /></g>
      </svg>
      <figcaption>${height}</figcaption>
    </figure>`;
}
