import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { PointSmoother, bodyTurn, toFrame } from "./geometry.js";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const model = (size) =>
  `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${size}/float16/1/pose_landmarker_${size}.task`;

const SLOW_MS = 110;     // slower than about 9 frames a second loses quick reps
const WARM_UP = 10;      // the first frames are always slow
const SAMPLE = 30;

/** MediaPipe Pose. Uses the "full" model, and steps down to "lite" once if the device can't keep up. */
export class PoseDetector {
  steady = new PointSmoother();

  async load() {
    this.files ??= await FilesetResolver.forVisionTasks(WASM);
    if (!this.landmarker) {
      this.landmarker = await this.create("full");
      // The first picture takes seconds while the model starts up. Get that over with before anyone is moving.
      this.landmarker.detectForVideo(Object.assign(document.createElement("canvas"), { width: 320, height: 240 }), performance.now());
    }
    this.size ??= "full";
    this.frames = 0;
    this.spent = 0;
  }

  async create(size) {
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: model(size), delegate },
      runningMode: "VIDEO", numPoses: 1,
    });
    try {
      return await PoseLandmarker.createFromOptions(this.files, options("GPU"));
    } catch (error) {
      console.warn("GPU pose model unavailable, using the CPU.", error);
      return PoseLandmarker.createFromOptions(this.files, options("CPU"));
    }
  }

  detect(video, now) {
    const started = performance.now();
    const result = this.landmarker.detectForVideo(video, now);
    this.watchSpeed(performance.now() - started);
    const landmarks = result.landmarks?.[0];
    if (!landmarks) return { points: null, turn: null };
    return {
      points: this.steady.next(toFrame(landmarks, video.videoWidth / video.videoHeight), now),
      turn: bodyTurn(result.worldLandmarks?.[0]),
    };
  }

  watchSpeed(ms) {
    if (this.size !== "full" || this.switching) return;
    this.frames += 1;
    if (this.frames <= WARM_UP) return;
    this.spent += ms;
    if (this.frames < WARM_UP + SAMPLE) return;
    const average = this.spent / SAMPLE;
    this.frames = WARM_UP;
    this.spent = 0;
    if (average < SLOW_MS) return;
    this.switching = true;
    this.create("lite").then((lite) => {
      const old = this.landmarker;
      this.landmarker = lite;
      this.size = "lite";
      old.close();
    }).catch((error) => console.warn("Could not load the lighter pose model.", error))
      .finally(() => { this.switching = false; });
  }
}
