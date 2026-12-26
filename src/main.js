import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/figtree";
import "./styles.css";
import { analyse } from "./analysis.js";
import { pastWorkouts, saveWorkout } from "./history.js";
import { PoseDetector } from "./pose/detector.js";
import { EXERCISES, exerciseById } from "./pose/exercises.js";
import { NECK_CHECKS, NeckTracker } from "./pose/neckTracker.js";
import { RepTracker } from "./pose/repTracker.js";
import { Session, formatClock, formatLength } from "./session.js";
import { analysisOpen, onAnalysisClose, openAnalysis } from "./ui/analysisDialog.js";
import { cameraDrawing, mountFigure } from "./ui/figure.js";
import { countUp, move, pop, reveal, revealAll, say } from "./ui/motion.js";
import { drawSkeleton } from "./ui/overlay.js";

const $ = (id) => document.getElementById(id);
const COUNTDOWN = 5;
const SET_UP = {
  posture: {
    title: "Check how you're holding your neck",
    steps: "Sit side-on to catch your head drifting forward, or face the camera to catch it tilting.",
    camera: { angle: "90° to your side, or 0° in front", height: "Eye level", distance: "0.7–1.5 m away", tilt: "Upright, lens level", fit: "Head and shoulders, hips if you can" },
  },
};

const video = $("camera");
const canvas = $("overlay");
const checks = [...document.querySelectorAll('input[name="check"]')];
const modeButtons = [...document.querySelectorAll("[data-mode]")];
const inputs = ["repsInput", "setsInput", "minutesInput", "secondsInput"].map($);
const detector = new PoseDetector();
const necks = Object.fromEntries(Object.keys(NECK_CHECKS).map((name) => [name, new NeckTracker(name)]));

let mode = "exercise";
let exercise = EXERCISES[0];
let reps = new RepTracker(exercise);
let stream = null;
let starting = false;
let facing = "user";
let frameRequest = null;
let lastVideoTime = -1;
let session = null;
let countdown = null;
let calibrating = null;
let lastAnalysis = null;
let voice = false;
let lastSpoken = { text: "", at: 0 };
let wakeLock = null;
let stopIntroFigure = () => {};
const cardFigures = new Map();

/* ---------- small helpers ---------- */

function toast(message) {
  const box = $("toast");
  box.textContent = message;
  box.hidden = true;
  reveal(box, { y: 30 });
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.hidden = true; }, 4500);
}

/** Reads short cues out loud, because you can't read the screen from three metres away. */
function speak(text, { always = false } = {}) {
  if (!voice || !window.speechSynthesis) return;
  const now = performance.now();
  if (!always && (speechSynthesis.speaking || (text === lastSpoken.text && now - lastSpoken.at < 6000))) return;
  lastSpoken = { text, at: now };
  if (always) speechSynthesis.cancel();
  speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(text), { rate: 1.05, lang: "en" }));
}

async function keepScreenOn(on) {
  try {
    if (on) wakeLock ??= await navigator.wakeLock?.request("screen");
    else { await wakeLock?.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}

const whole = (input, min, max) => {
  const value = input.valueAsNumber;
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
};

function targets() {
  if (mode === "exercise") {
    const [r, s] = [whole($("repsInput"), 1, 100), whole($("setsInput"), 1, 20)];
    return r && s ? { reps: r, sets: s } : null;
  }
  const [m, s] = [whole($("minutesInput"), 0, 180), whole($("secondsInput"), 0, 59)];
  return m != null && s != null && m + s > 0 ? { durationMs: (m * 60 + s) * 1000 } : null;
}

/* ---------- choosing what to do ---------- */

const figureId = ({ id, view, viewNames }) => (viewNames.length > 1 && view === "front" ? `${id}Front` : id);

function buildPicker() {
  $("exercisePicker").innerHTML = EXERCISES.map(({ id, name, short, viewNames }) => `
    <button type="button" class="pick" data-exercise="${id}" aria-pressed="false">
      <span class="pick-figure"></span>
      <span class="pick-text"><strong>${name}</strong><small>${short}</small></span>
      <span class="pick-view">${viewNames.length > 1 ? "Side or front" : "Front view"}</span>
    </button>`).join("");
  document.querySelectorAll("[data-exercise]").forEach((button) => {
    button.addEventListener("click", () => chooseExercise(button.dataset.exercise));
  });
}

function chooseExercise(id) {
  if (session || countdown) return;
  exercise = exerciseById(id);
  reps = new RepTracker(exercise);
  document.querySelectorAll("[data-exercise]").forEach((button) => {
    const active = button.dataset.exercise === id;
    if (active && button.getAttribute("aria-pressed") !== "true") pop(button, 0.97);
    button.setAttribute("aria-pressed", String(active));
    cardFigures.get(button)?.();
    cardFigures.set(button, mountFigure(button.querySelector(".pick-figure"), button.dataset.exercise, { loop: active }));
  });
  showSetUp();
}

function chooseView(view) {
  if (session || countdown || view === exercise.view) return;
  exercise = exerciseById(exercise.id, view);
  reps = new RepTracker(exercise);
  showSetUp();
  document.querySelector(`[data-view="${view}"]`)?.focus({ preventScroll: true });
}

function chooseMode(next, { animated = true } = {}) {
  if (session || countdown || calibrating) return;
  mode = next;
  modeButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mode === mode)));
  const x = mode === "exercise" ? "0%" : "100%";
  move(document.querySelector(".modes-pill"), { x }, animated ? undefined : { duration: 0 });
  const isExercise = mode === "exercise";
  $("exercisePicker").hidden = !isExercise;
  $("posturePicker").hidden = isExercise;
  $("exerciseSettings").hidden = !isExercise;
  $("postureSettings").hidden = isExercise;
  Object.values(necks).forEach((neck) => neck.reset());
  reps.reset();
  showSetUp();
  if (animated) revealAll([...document.querySelectorAll(isExercise ? ".pick" : "#posturePicker > *")]);
}

function showSetUp() {
  const isExercise = mode === "exercise";
  const camera = isExercise ? exercise.camera : SET_UP.posture.camera;
  $("introTitle").textContent = isExercise ? exercise.name : SET_UP.posture.title;
  $("introSteps").textContent = isExercise ? exercise.steps : SET_UP.posture.steps;
  $("introCamera").textContent = `Camera: ${camera.angle}, ${camera.height.toLowerCase()}, ${camera.distance}`;
  $("report").hidden = true;
  stopIntroFigure();
  stopIntroFigure = mountFigure($("introFigure"), isExercise ? figureId(exercise) : "neckSide");

  const views = isExercise && exercise.viewNames.length > 1 ? `
    <div class="views" role="group" aria-label="Camera view">${exercise.viewNames.map((name) => `
      <button type="button" data-view="${name}" aria-pressed="${name === exercise.view}">${name === "side" ? "Side view" : "Front view"}</button>`).join("")}
    </div>` : "";
  $("viewPicker").innerHTML = views;
  $("viewPicker").hidden = !views;
  $("cameraGuide").innerHTML = `
    <div class="card-head"><h2>Where to put the camera</h2></div>
    <div class="guide-body"><div class="guide-drawings">${cameraDrawing({ view: isExercise ? exercise.view : "side", height: camera.height })}</div>
    <dl>
      <div><dt>Camera angle</dt><dd>${camera.angle}</dd></div>
      <div><dt>Height</dt><dd>${camera.height}</dd></div>
      <div><dt>Distance</dt><dd>${camera.distance}</dd></div>
      <div><dt>Phone tilt</dt><dd>${camera.tilt}</dd></div>
      <div><dt>In the picture</dt><dd>${camera.fit}</dd></div>
      ${isExercise ? `<div class="wide"><dt>Checks</dt><dd>${exercise.checks}</dd></div>
      <div class="wide"><dt>Can't see</dt><dd>${exercise.misses}</dd></div>` : ""}
    </dl></div>`;
  revealAll([...document.querySelectorAll("#cameraGuide figure, #cameraGuide dl > div")]);
  buildLive();
  setHud({ count: mode === "exercise" ? 0 : "–", label: mode === "exercise" ? "reps" : "neck", arc: 0, state: "idle", feedback: isExercise ? exercise.start : "Looking for you…" });
  refresh();
}

/* ---------- live numbers ---------- */

function buildLive() {
  const cards = mode === "exercise"
    ? Object.entries(exercise.metrics)
    : checks.filter((check) => check.checked).map((check) => [check.value, NECK_CHECKS[check.value].name]);
  $("live").innerHTML = cards.length
    ? cards.map(([key, label]) => `<div class="metric" data-metric="${key}"><span>${label}</span><strong>–</strong><small></small></div>`).join("")
    : `<p class="note">Turn on at least one neck check.</p>`;
}

function setMetric(key, value, note = "", state = "idle") {
  const card = document.querySelector(`[data-metric="${key}"]`);
  if (!card) return;
  card.dataset.state = state;
  card.querySelector("strong").textContent = typeof value === "number" ? `${Math.round(value)}°` : value ?? "–";
  card.querySelector("small").textContent = note;
}

function setHud({ count, label, arc, state, feedback }) {
  $("repCount").textContent = count;
  $("repTarget").textContent = label;
  $("ringArc").style.strokeDashoffset = String(1 - arc);
  $("stage").dataset.state = state;
  say($("feedback"), feedback);
}

function repLabel() {
  return session?.mode === "exercise" ? `of ${session.targetReps}` : "reps";
}

/* ---------- each camera frame ---------- */

function onExerciseFrame(points, turn, now) {
  const out = reps.next(points, turn, now);
  if (out.rep) {
    session?.addRep(out.rep);
    pop($("repRing"));
    const count = session ? session.repsInSet || session.targetReps : out.reps;
    speak(out.rep.good ? String(count) : `${count}. ${out.feedback}`, { always: true });
  } else if (out.issues.length) {
    speak(out.feedback);
  } else if (out.state !== "tracking" && session?.running) {
    speak(out.feedback);
  }
  session?.setIssues(out.issues, now);

  const state = out.issues.length ? "warn" : out.full ? "good" : "idle";
  const finishedSet = session && session.reps > 0 && session.repsInSet === 0 && !out.inRep;
  setHud({
    count: session ? (finishedSet ? session.targetReps : session.repsInSet) : out.reps,
    label: repLabel(), arc: out.progress, state, feedback: out.feedback,
  });
  for (const key of Object.keys(exercise.metrics)) setMetric(key, out.metrics[key], "", state === "warn" ? "warn" : "idle");
  if (out.rep) refresh();
  return state;
}

function onPostureFrame(points, turn, now) {
  const issues = [];
  const active = [];
  const waiting = [];
  for (const { value: name, checked } of checks) {
    if (!checked) continue;
    const config = NECK_CHECKS[name];
    const out = necks[name].next(points, turn, now);
    if (out.state !== "tracking") {
      waiting.push(out.state === "view" ? config.turnHint : "Move so your head and shoulders are in the picture");
      setMetric(name, "–", out.state === "view" ? config.turnHint : "Can't see you clearly", "idle");
      continue;
    }
    calibrating?.samples[name]?.push(out.raw);
    if (out.alert) issues.push(name);
    active.push({ name, ...out });
    setMetric(name, out.angle, out.alert ? `Over your ${Math.round(out.limit)}° limit` : "Looking good", out.alert ? "warn" : "good");
  }
  session?.setIssues(issues, now);

  const worst = active.sort((a, b) => b.angle / b.limit - a.angle / a.limit)[0];
  const advice = { neckSide: "Bring your head back over your shoulders.", neckFront: "Level your head." };
  const feedback = calibrating ? "Hold your best posture…"
    : issues.length ? advice[issues[0]]
    : worst ? "Your neck looks good."
    : waiting.length ? `${waiting[0]}.` : "Turn on at least one neck check.";
  if (issues.length) speak(feedback);
  const state = issues.length ? "warn" : worst ? "good" : "idle";
  setHud({
    count: worst ? `${Math.round(worst.angle)}°` : "–", label: "neck",
    arc: worst ? Math.min(1, worst.angle / (worst.limit * 2)) : 0, state, feedback,
  });
  return state;
}

function onFrame() {
  frameRequest = requestAnimationFrame(onFrame);
  if (!stream || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  if (analysisOpen()) return; // reading the results, so don't count or talk
  const now = performance.now();
  const { points, turn } = detector.detect(video, now);
  let state = "idle";
  if (session && !session.running) {
    setHud({ count: $("repCount").textContent, label: $("repTarget").textContent, arc: 0, state, feedback: "Paused." });
  } else if (countdown) {
    setHud({ count: 0, label: repLabel(), arc: 0, state, feedback: "Get into position." });
  } else {
    state = mode === "exercise" ? onExerciseFrame(points, turn, now) : onPostureFrame(points, turn, now);
  }
  drawSkeleton(canvas, video, points, state);
  if (session?.isDone(now)) finish();
}

/* ---------- camera ---------- */

async function openStream() {
  const media = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
  video.srcObject = media;
  try {
    await video.play();
  } catch (error) {
    media.getTracks().forEach((track) => track.stop());
    throw error;
  }
  media.getVideoTracks()[0].addEventListener("ended", () => { if (stream === media) stopCamera(); });
  return media;
}

function fitStage() {
  if (!video.videoWidth) return;
  $("stage").style.setProperty("--ratio", String(video.videoWidth / video.videoHeight));
  $("stage").classList.toggle("mirrored", facing === "user");
}

const CAMERA_ERRORS = {
  NotAllowedError: "Camera access is blocked. Allow it in your browser's site settings, then try again.",
  NotFoundError: "No camera found on this device.",
  NotReadableError: "Another app is using the camera. Close it, then try again.",
};

async function startCamera() {
  if (stream || starting) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("The camera only works on https or localhost.");
    return;
  }
  starting = true;
  const button = $("cameraButton");
  button.disabled = true;
  button.textContent = "Getting ready…";
  try {
    // Ask for the camera first, so the permission question comes straight after the tap.
    const media = await openStream();
    try {
      await detector.load();
    } catch (error) {
      media.getTracks().forEach((track) => track.stop());
      throw Object.assign(new Error("Couldn't load the pose model. Check your connection and try again."), { cause: error, friendly: true });
    }
    stream = media;
    lastVideoTime = -1;
    fitStage();
    resetTracking();
    stopIntroFigure();
    showCamera(true);
    keepScreenOn(true);
    onFrame();
    $("stage").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    console.error(error);
    video.srcObject = null;
    toast(error.friendly ? error.message : CAMERA_ERRORS[error.name] ?? "Couldn't start the camera. Try again.");
  } finally {
    starting = false;
    button.disabled = false;
    button.textContent = "Start camera";
    refresh();
  }
}

function showCamera(on) {
  document.querySelector(".layout").classList.toggle("is-live", on);
  $("live").hidden = !on;
  $("feedback").hidden = !on;
  $("hud").hidden = !on;
  if (on) $("intro").hidden = true;
  else reveal($("intro"), { y: 0 });
  if (on) revealAll([$("repRing"), ...document.querySelectorAll(".metric")]);
}

function resetTracking() {
  reps.reset();
  Object.values(necks).forEach((neck) => neck.reset());
}

function stopCamera() {
  cancelCountdown();
  cancelCalibration();
  if (session?.running) session.pause(performance.now());
  cancelAnimationFrame(frameRequest);
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  drawSkeleton(canvas, video, null);
  keepScreenOn(false);
  $("stage").dataset.state = "idle";
  $("stage").classList.remove("mirrored");
  $("stage").style.removeProperty("--ratio");
  showCamera(false);
  if (session) {
    refresh();
    stopIntroFigure();
    stopIntroFigure = mountFigure($("introFigure"), mode === "exercise" ? figureId(exercise) : "neckSide");
  } else {
    showSetUp();
  }
}

async function flipCamera() {
  if (!stream || starting) return;
  starting = true;
  $("switchButton").disabled = true;
  const before = facing;
  stream.getTracks().forEach((track) => track.stop());
  try {
    facing = facing === "user" ? "environment" : "user";
    try {
      stream = await openStream();
    } catch {
      facing = before;
      stream = await openStream();
      toast("Couldn't switch to the other camera.");
    }
    lastVideoTime = -1;
    fitStage();
    resetTracking();
  } catch (error) {
    console.error(error);
    stopCamera();
    toast("The camera stopped. Start it again.");
  } finally {
    starting = false;
    $("switchButton").disabled = false;
  }
}

/* ---------- session ---------- */

function beginCountdown() {
  if (!stream || session || countdown || calibrating || !targets()) return;
  $("report").hidden = true;
  $("stage").scrollIntoView({ behavior: "smooth", block: "nearest" });
  let left = COUNTDOWN;
  const box = $("countdown");
  box.hidden = false;
  const tick = () => {
    if (left === 0) {
      cancelCountdown();
      startSession();
      return;
    }
    box.textContent = left;
    move(box, { opacity: [0, 1], scale: [1.6, 1] });
    speak(String(left), { always: true });
    left -= 1;
  };
  countdown = setInterval(tick, 1000);
  tick();
  refresh();
}

function cancelCountdown() {
  clearInterval(countdown);
  countdown = null;
  $("countdown").hidden = true;
}

function startSession() {
  const target = targets();
  if (!target) return refresh();
  resetTracking();
  session = new Session({ mode, exercise, ...target }, performance.now());
  speak("Go", { always: true });
  refresh();
}

function togglePause() {
  if (countdown) {
    cancelCountdown();
    return refresh();
  }
  if (!session) return;
  const now = performance.now();
  if (session.running) session.pause(now);
  else if (stream) {
    resetTracking();
    session.resume(now);
  }
  refresh();
}

function finish() {
  if (!session) return;
  session.pause(performance.now());
  const done = session;
  session = null;
  resetTracking();
  if (done.mode === "exercise") showAnalysis(done);
  else showReport(done);
  speak("Session complete", { always: true });
  refresh();
}

function showAnalysis(done) {
  const result = analyse(done, done.savedMs);
  const earlier = pastWorkouts(done.exercise.historyId);
  const saved = result.reps.length > 0 && saveWorkout(result);
  lastAnalysis = [result, earlier, saved];
  openAnalysis(...lastAnalysis);
}

function showReport(done) {
  const { elapsedMs, badMs, issues } = done.report();
  const score = elapsedMs ? Math.round((1 - badMs / elapsedMs) * 100) : 0;
  $("reportTitle").textContent = "Neck posture: your results";
  const rows = issues.map(({ name, ms, longest }) => ({
    label: name === "neckSide" ? "Head too far forward" : "Head tilted", tip: `Longest stretch ${formatLength(longest)}`,
    value: formatLength(ms), share: ms / elapsedMs,
  }));
  $("reportBody").innerHTML = `
    <div class="report-top">
      <p class="score"><strong>0%</strong><span>of the time in good posture</span></p>
      <dl>
        <div><dt>Session</dt><dd>${formatClock(elapsedMs)}</dd></div>
        <div><dt>Time with an issue</dt><dd>${formatLength(badMs)}</dd></div>
      </dl>
    </div>
    <div class="report-rows">${rows.length ? rows.map((row) => `
      <div class="report-row">
        <span><strong>${row.label}</strong><small>${row.tip}</small></span><b>${row.value}</b>
        <i><span data-share="${Math.min(1, row.share)}"></span></i>
      </div>`).join("") : `<p class="note">No issues spotted. Nicely done.</p>`}</div>`;
  $("report").hidden = true;
  reveal($("report"), { y: 24 });
  countUp(document.querySelector("#report .score strong"), score, (value) => `${value}%`);
  revealAll([...document.querySelectorAll(".report-row")]);
  document.querySelectorAll("[data-share]").forEach((bar) => {
    move(bar, { width: ["0%", `${bar.dataset.share * 100}%`] }, { duration: 0.7, ease: "easeOut", delay: 0.2 });
  });
  $("report").scrollIntoView({ behavior: "smooth", block: "nearest" });
  $("reportTitle").focus({ preventScroll: true });
}

function calibrate() {
  if (!stream || session || countdown || calibrating) return;
  calibrating = { samples: Object.fromEntries(checks.filter((c) => c.checked).map((c) => [c.value, []])) };
  calibrating.timer = setTimeout(() => {
    const { samples } = calibrating;
    calibrating = null;
    const done = Object.entries(samples).filter(([name, list]) => necks[name].calibrate(list)).map(([name]) => NECK_CHECKS[name].view);
    toast(done.length ? `Calibrated for the ${done.join(" and ")} view.` : "Couldn't see you clearly. Turn side-on or face the camera, then try again.");
    refresh();
  }, 3000);
  refresh();
}

function cancelCalibration() {
  if (!calibrating) return;
  clearTimeout(calibrating.timer);
  calibrating = null;
}

/* ---------- keeping the buttons in step ---------- */

function refreshClock() {
  const now = performance.now();
  const target = targets();
  let ms = 0;
  if (session) ms = session.mode === "posture" ? session.durationMs - session.elapsed(now) : session.elapsed(now);
  else if (mode === "posture") ms = target?.durationMs ?? 0;
  $("clock").textContent = formatClock(session?.mode === "posture" ? Math.ceil(ms / 1000) * 1000 : ms);
  $("clockLabel").textContent = mode === "posture" ? "Time left" : "Time";
}

function refresh() {
  const busy = Boolean(session || countdown);
  const isExercise = mode === "exercise";
  $("startButton").hidden = busy;
  $("startButton").textContent = isExercise ? "Start workout" : "Start session";
  $("startButton").disabled = !stream || !targets() || Boolean(calibrating) || (!isExercise && !checks.some((c) => c.checked));
  $("pauseButton").hidden = !busy;
  $("pauseButton").textContent = countdown ? "Cancel" : session?.running ? "Pause" : "Resume";
  $("pauseButton").disabled = !stream;
  $("finishButton").hidden = !session;
  $("reopenButton").hidden = busy || !isExercise || !lastAnalysis;
  $("calibrateButton").disabled = !stream || busy || Boolean(calibrating);
  $("calibrateButton").textContent = calibrating ? "Hold still…" : "Calibrate";
  [...inputs, ...checks, ...modeButtons, ...document.querySelectorAll("[data-exercise], [data-minutes], [data-view]")]
    .forEach((control) => { control.disabled = busy || Boolean(calibrating); });
  document.querySelectorAll("[data-minutes]").forEach((button) => {
    button.setAttribute("aria-pressed", String(targets()?.durationMs === button.dataset.minutes * 60000));
  });

  const dots = $("setDots");
  dots.hidden = !isExercise || !targets();
  if (!dots.hidden) {
    const [total, done] = [session?.targetSets ?? targets().sets, session?.setsDone ?? 0];
    dots.setAttribute("aria-label", `${done} of ${total} sets finished`);
    if (dots.dataset.key !== `${done}/${total}`) {
      dots.dataset.key = `${done}/${total}`;
      dots.innerHTML = Array.from({ length: total }, (_, i) => `<i class="${i < done ? "done" : ""}"></i>`).join("");
      if (done) pop(dots.children[done - 1], 2);
    }
  }

  $("sessionHint").textContent = !targets()
    ? isExercise ? "Use 1–100 reps and 1–20 sets." : "Use up to 180 minutes and 0–59 seconds."
    : !stream ? session ? "Paused. Start the camera to carry on, or finish early." : "Start the camera first."
    : countdown ? "Get into position."
    : !session ? isExercise ? "Practise freely, or start a workout to track sets." : "Your results appear when the time is up."
    : session.running ? isExercise ? "Counting. Your results appear after the last set." : "Watching your neck. Carry on with what you were doing."
    : "Paused.";
  refreshClock();
}

$("viewPicker").addEventListener("click", ({ target }) => {
  const button = target.closest("[data-view]");
  if (button) chooseView(button.dataset.view);
});
$("cameraButton").addEventListener("click", startCamera);
$("stopButton").addEventListener("click", stopCamera);
$("switchButton").addEventListener("click", flipCamera);
$("startButton").addEventListener("click", beginCountdown);
$("pauseButton").addEventListener("click", togglePause);
$("finishButton").addEventListener("click", finish);
$("calibrateButton").addEventListener("click", calibrate);
$("reopenButton").addEventListener("click", () => openAnalysis(...lastAnalysis));
onAnalysisClose(() => {
  resetTracking();
  refresh();
});
$("newSessionButton").addEventListener("click", () => {
  $("report").hidden = true;
  $("stage").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("voiceButton").addEventListener("click", () => {
  voice = !voice;
  $("voiceButton").setAttribute("aria-pressed", String(voice));
  $("voiceButton").textContent = voice ? "Voice on" : "Voice off";
  if (voice) speak("Voice on", { always: true });
  else window.speechSynthesis?.cancel();
});
modeButtons.forEach((button) => button.addEventListener("click", () => chooseMode(button.dataset.mode)));
inputs.forEach((input) => input.addEventListener("input", refresh));
checks.forEach((check) => check.addEventListener("change", () => {
  necks[check.value].reset();
  buildLive();
  refresh();
}));
document.querySelectorAll("[data-minutes]").forEach((button) => button.addEventListener("click", () => {
  $("minutesInput").value = button.dataset.minutes;
  $("secondsInput").value = 0;
  refresh();
}));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !stream) return;
  wakeLock = null; // browsers drop it when the page is hidden
  keepScreenOn(true);
});
setInterval(() => {
  if (!session?.running) return;
  refreshClock();
  if (session.isDone(performance.now())) finish();
}, 250);

buildPicker();
chooseExercise(EXERCISES[0].id);
chooseMode("exercise", { animated: false });
