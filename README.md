# Posture Check

Checks your neck posture and counts exercise reps with your camera, using MediaPipe Pose. The video never leaves your device.

## Run it

Needs Node.js 22 or newer.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # rep counting, form checks, neck angles and session timing
npm run build    # output in dist/
```

Browsers only allow the camera on `localhost` or HTTPS, so use a deployed address to test on a phone.

## Exercises

Keep the phone upright with the lens level, not tilted up or down. 0° means the camera is straight in front of you, and 90° means it's directly to your side.

| Exercise | Camera angle | Camera height | Distance | In the picture | Form checks |
|---|---|---|---|---|---|
| Bodyweight squat, side | 90° | Hip | 2.5–3 m | Head to feet | Depth, knees past toes, leaning forward |
| Bodyweight squat, front | 0° | Hip | 2.5–3 m | Head to feet | Depth, knees falling inwards, leaning sideways |
| Bicep curl, side | 90° | Chest | 1.5–2 m | Head to hips | Range, elbow drifting forward, body swing |
| Bicep curl, front | 0° | Chest | 2–2.5 m | Head to hips | Range of both arms, uneven arms, elbows flaring out, leaning sideways |
| Side arm raise | 0°, front | Chest | 2–2.5 m | Head to hips, arms wide | Range, too high, uneven, bent elbows |
| Overhead press | 0°, front | Chest | 2–2.5 m | Hips to raised hands | Range, uneven, side lean |
| Standing knee raise | 0°, front | Hip | 2.5–3 m | Head to feet | Knee height, side lean |

Squats and curls can be filmed from the side or the front. Each view shows different mistakes, so the app lists what the chosen view can't see. Scores are kept separately for each view.

## Neck checks

- **From the side (90°):** head too far forward. Alerts above 15°.
- **From the front (0°):** head tilted to one side. Alerts above 6°, measured against your shoulders.

Put the camera at eye level. An alert needs a full second of poor posture. **Calibrate** measures from your own good posture instead of the defaults.

## Workout analysis

A pop-up opens after each workout, and **See last analysis** opens it again. It shows:

- the one thing to work on next, and other corrections
- how far each rep went, its speed and what to fix
- left and right compared, where the camera can see both
- whether form dropped as you tired (needs 6 reps)
- progress against earlier workouts, stored only in this browser

The advice comes from fixed rules in `src/analysis.js`.

## How detection works

- Uses the full MediaPipe pose model, and switches to the lite one if the device is too slow.
- Corrects angles for the shape of the video, and ignores points MediaPipe guesses outside the picture.
- Only measures when you're turned the right way for that check.
- Steadies every body point first, and ignores one that jumps away for a frame or two.
- Allows for not standing exactly side-on, and for arms and legs looking different when they point at the camera.
- Measures body swing, front squat depth and front curls from how you stand at the start.
- Waits until you're standing still again if the picture freezes or you walk to a new spot.
- Smooths the numbers. A rep needs a clear start, movement and return, so shaking or a few hidden frames don't change the count.

Thresholds are in `src/pose/exercises.js` and `src/pose/neckTracker.js`. To add an exercise, add an entry to `EXERCISES` and a figure in `src/ui/figure.js`.

Camera estimates are approximate. They're a guide, not medical advice or professional coaching.

## Accuracy

The limits were set by filming two 3D people with exactly known form, from different angles, and running the videos through MediaPipe.

- 64 of 68 scenes were judged correctly. On the 48 that the version before this one could also film, it went from 28 to 46.
- The limits were tuned on these same scenes, so expect real people to score lower.
- A squat counts as "knees past your toes" from about 3 cm.
- Shuffling about counted no reps.

Known weak spots:

- Very low knee raises and half curls filmed from the front aren't counted, instead of being marked as short.
- The lighter model used on slow phones misjudges some reps.
- A lifted heel shows up as "knees past your toes". It can't be told apart.
- A rounded back can't be seen, because MediaPipe has no points along the spine.

## Deploy

Any static host works. Build command: `npm run build`. Output folder: `dist`.
