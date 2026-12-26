// The pop-up after a workout. Everything shown here comes from analyse() and history.js.
import { plural, problemText, seconds } from "../analysis.js";
import { clearWorkouts, pastWorkouts } from "../history.js";
import { formatClock } from "../session.js";
import { countUp, move, revealAll } from "./motion.js";

const dialog = document.getElementById("analysis");
const body = document.getElementById("analysisBody");
const degrees = (value) => `${Math.round(value)}°`;
const day = (at) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });

const lower = (text) => text[0].toLowerCase() + text.slice(1);

export const analysisOpen = () => dialog.open;

/** `earlier` is the history from before this workout was saved. `saved` is false when the browser wouldn't store it. */
export function openAnalysis(result, earlier, saved) {
  const { exercise, reps, good, score, elapsedMs, setsDone, targetSets } = result;
  document.getElementById("analysisTitle").textContent = `${exercise.name}${exercise.viewNames.length > 1 ? `, ${exercise.view} view` : ""}: your analysis`;
  body.innerHTML = reps.length ? `
    <div class="report-top">
      <p class="score"><strong>${score}%</strong><span>of reps with good form</span></p>
      <dl>
        <div><dt>Good reps</dt><dd>${good} of ${reps.length}</dd></div>
        <div><dt>Sets finished</dt><dd>${setsDone} of ${targetSets}</dd></div>
        <div><dt>Time</dt><dd>${formatClock(elapsedMs)}</dd></div>
      </dl>
    </div>
    ${priority(result)}
    ${corrections(result)}
    <p class="note">This view checks: ${lower(result.exercise.checks)}. It can't see: ${lower(result.exercise.misses)}</p>
    ${chart(result)}
    ${insights(result)}
    <section id="historyBlock">${history(result, earlier, saved)}</section>
    ${table(result)}`
    : `<p class="note">No reps were counted. Check where the camera is, make sure your body is in the picture, then try again.</p>`;

  dialog.showModal();
  body.scrollTop = 0;
  move(dialog, { opacity: [0, 1], y: [28, 0], scale: [0.97, 1] });
  if (!reps.length) return;
  countUp(body.querySelector(".score strong"), score, (value) => `${value}%`);
  revealAll([...body.children]);
  move([...body.querySelectorAll(".bar i")], { scaleY: [0, 1] }, { duration: 0.5, ease: "easeOut", delay: 0.15 });
  wireChart(result);
  body.querySelector("[data-clear]")?.addEventListener("click", () => {
    clearWorkouts(exercise.historyId);
    document.getElementById("historyBlock").innerHTML = `<h3>Your progress</h3><p class="note">History cleared for this exercise.</p>`;
  });
}

function priority({ priority: { title, tip, why } }) {
  return `<section class="priority"><h3>Work on this next time</h3><strong>${title}</strong><p>${tip}</p>${why ? `<small>${why}</small>` : ""}</section>`;
}

/** Only the mistakes the priority box hasn't covered already. */
function corrections({ mistakes, reps }) {
  const rest = mistakes.slice(1);
  if (!rest.length) return "";
  return `<section><h3>Also correct</h3><ul class="fixes">${rest.map(({ title, tip, count }) => `
    <li><span><strong>${title}</strong>${tip}</span><b>${count} of ${plural(reps.length, "rep")}</b></li>`).join("")}</ul></section>`;
}

function chart({ reps }) {
  return `<section>
    <h3>How far you went, rep by rep</h3>
    <p class="note">100% is the full range for this exercise.</p>
    <div class="chart">
      <div class="axis" aria-hidden="true"><span style="bottom:${100 / 1.2}%">100%</span><span style="bottom:${50 / 1.2}%">50%</span><span style="bottom:0">0%</span></div>
      <div class="plot-scroll" tabindex="0" role="group" aria-label="Chart of each rep. The same numbers are in the table below.">
        <div class="plot" style="--count:${reps.length}">
          <span class="grid" style="bottom:${50 / 1.2}%"></span>
          ${reps.map((rep, i) => `<button type="button" class="bar ${rep.good ? "" : "fix"} ${rep.inSet === 1 && i ? "new-set" : ""}" data-rep="${i}"
            aria-label="Set ${rep.set}, rep ${rep.inSet}: ${rep.percent}% of the range, ${rep.good ? "good" : "needs fixing"}"><i style="height:${Math.max(1.5, rep.percent / 1.2)}%"></i><em>${rep.good ? "" : "!"}</em></button>`).join("")}
          <span class="goal" style="bottom:${100 / 1.2}%"></span>
        </div>
      </div>
      <div class="tip" role="status" hidden></div>
    </div>
    <p class="legend"><span><i></i>Good rep</span><span><i class="fix"></i>! Needs fixing</span><span><i class="line"></i>Goal</span></p>
  </section>`;
}

function wireChart({ exercise, reps }) {
  const box = body.querySelector(".chart");
  const tip = box.querySelector(".tip");
  const show = (bar) => {
    const rep = reps[bar.dataset.rep];
    tip.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = rep.percent === 100 ? "Full range" : `${rep.percent}% of the full range`;
    const rest = document.createElement("span");
    rest.textContent = `Set ${rep.set}, rep ${rep.inSet}: ${exercise.goal.label.toLowerCase()} ${degrees(rep.reach)}. ${rep.good ? "Good rep." : rep.problems.map((name) => problemText(exercise, name).title).join(", ")}`;
    tip.append(strong, rest);
    tip.hidden = false;
    const [outer, inner] = [box.getBoundingClientRect(), bar.getBoundingClientRect()];
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(outer.width - half, Math.max(half, inner.left + inner.width / 2 - outer.left))}px`;
  };
  const hide = () => { tip.hidden = true; };
  box.querySelectorAll(".bar").forEach((bar) => {
    bar.addEventListener("pointermove", () => show(bar));
    bar.addEventListener("focus", () => show(bar));
    bar.addEventListener("click", () => show(bar));
    bar.addEventListener("pointerleave", hide);
    bar.addEventListener("blur", hide);
  });
}

function table({ exercise, reps }) {
  const { goal, phases, id } = exercise;
  const sets = groupBySet(reps);
  const legs = id === "kneeRaise";
  return `<section>
    <h3>Every rep</h3>
    <p class="note">${goal.label}: ${goal.hint}</p>
    ${sets.map(([set, list], i) => `
      <details ${i === 0 ? "open" : ""}>
        <summary>Set ${set}<span>${list.filter((rep) => rep.good).length} of ${list.length} good</span></summary>
        <table>
          <thead><tr><th scope="col">Rep</th><th scope="col">${goal.label}</th><th scope="col">${phases[0]}</th><th scope="col">${phases[1]}</th><th scope="col">Result</th></tr></thead>
          <tbody>${list.map((rep) => `
            <tr>
              <th scope="row">${rep.inSet}${legs ? ` <small>${Object.keys(rep.sides)[0] ?? ""}</small>` : ""}</th>
              <td>${degrees(rep.reach)}</td><td>${seconds(rep.times.first)}</td><td>${seconds(rep.times.second)}</td>
              <td><span class="tag ${rep.good ? "" : "fix"}">${rep.good ? "✓ Good" : "! Fix"}</span></td>
            </tr>
            ${advice(exercise, rep)}`).join("")}
          </tbody>
        </table>
      </details>`).join("")}
  </section>`;
}

function groupBySet(reps) {
  const sets = new Map();
  reps.forEach((rep) => sets.set(rep.set, [...(sets.get(rep.set) ?? []), rep]));
  return [...sets];
}

function advice(exercise, rep) {
  const lines = rep.problems.map((name) => {
    const { title, tip } = problemText(exercise, name);
    return `<strong>${title}.</strong> ${tip}`;
  });
  if (rep.rushed.length) lines.push(`<strong>Rushed.</strong> Slow down the "${rep.rushed.map((phase) => exercise.phases[phase === "first" ? 0 : 1].toLowerCase()).join('" and "')}" part.`);
  return lines.length ? `<tr class="advice"><td colspan="5">${lines.map((line) => `<p>${line}</p>`).join("")}</td></tr>` : "";
}

function insights({ speed, balance, tired, exercise }) {
  const { phases } = exercise;
  const sides = balance.left == null ? "" : `<small>Left ${degrees(balance.left)}, right ${degrees(balance.right)} on average</small>`;
  return `<section class="insights">
    <div><h3>Speed</h3><p>${speed.text}</p><small>${phases[0]} ${seconds(speed.first)}, ${phases[1].toLowerCase()} ${seconds(speed.second)} on average</small></div>
    <div><h3>Left and right</h3><p>${balance.text}</p>${sides}</div>
    <div><h3>Tiredness</h3><p>${tired.text}</p></div>
  </section>`;
}

function history({ score, good, reps }, earlier, saved) {
  const last = earlier[0];
  const change = last ? score - last.score : 0;
  const summary = !last ? "This is your first recorded workout for this exercise. Next time you'll see how you compare."
    : change > 0 ? `Good form went up from ${last.score}% to ${score}%.`
    : change < 0 ? `Good form went down from ${last.score}% to ${score}%.`
    : `Good form stayed at ${score}%.`;
  const rows = [{ reps: reps.length, good, score }, ...earlier.slice(0, 5).map((w) => ({ ...w, label: day(w.at) }))];
  return `<h3>Your progress</h3>
    <p>${summary}</p>
    ${last ? `<table><thead><tr><th scope="col">Workout</th><th scope="col">Good reps</th><th scope="col">Good form</th></tr></thead>
      <tbody>${rows.map((row, i) => `<tr><th scope="row">${i ? row.label : "This one"}</th><td>${row.good} of ${row.reps}</td><td>${row.score}%</td></tr>`).join("")}</tbody></table>` : ""}
    <p class="note">${saved ? "Saved only in this browser, never uploaded." : "This browser didn't let the app save your history."}
      ${saved ? `<button type="button" class="link" data-clear>Clear history</button>` : ""}</p>`;
}

document.getElementById("analysisClose").addEventListener("click", () => dialog.close());
// A tap on the dark area outside the pop-up closes it too. Esc works by itself.
dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
export const onAnalysisClose = (callback) => dialog.addEventListener("close", callback);
