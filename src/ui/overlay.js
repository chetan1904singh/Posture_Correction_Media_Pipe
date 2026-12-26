import { L, seen } from "../pose/geometry.js";

const BONES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32],
];
const HEAD = [L.leftEar, L.rightEar, L.nose];
const COLORS = { idle: "#c9d2ff", good: "#4be3a4", warn: "#ff9a62" };

/** Draws the skeleton exactly over the video, whatever shape the video and the box around it are. */
export function drawSkeleton(canvas, video, points, state = "idle") {
  const ratio = window.devicePixelRatio || 1;
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (!points) return;

  // Same maths as CSS object-fit: contain. Points are in units of the video's height.
  const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
  const unit = video.videoHeight * scale;
  const left = (width - video.videoWidth * scale) / 2;
  const top = (height - unit) / 2;
  const at = (p) => [left + p.x * unit, top + p.y * unit];

  context.lineCap = "round";
  for (const [color, line] of [["rgba(15, 18, 50, 0.45)", 9], [COLORS[state], 5]]) {
    context.strokeStyle = color;
    context.lineWidth = line;
    context.beginPath();
    for (const [a, b] of BONES) {
      if (!seen(points[a], points[b])) continue;
      context.moveTo(...at(points[a]));
      context.lineTo(...at(points[b]));
    }
    context.stroke();
  }
  context.fillStyle = "#fff";
  for (const index of [...new Set([...BONES.flat(), ...HEAD])]) {
    if (!seen(points[index])) continue;
    context.beginPath();
    context.arc(...at(points[index]), 4.5, 0, Math.PI * 2);
    context.fill();
  }
}
