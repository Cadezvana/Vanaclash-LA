/**
 * The speedometer is a display-only follower: continuous acceleration must be
 * tracked exactly (same time to reach each speed), while teleports are swept
 * across so the digits count instead of snapping.
 */
import { Speedometer, SPEED_SWEEP } from '../src/ui/Speedometer.js';

let failures = 0;
let checks = 0;
const ok = (cond, label, extra = '') => {
  checks++;
  if (cond) console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  else {
    failures++;
    console.log(`  \x1b[31m✗\x1b[0m ${label} ${extra}`);
  }
};
const near = (a, b, tol, label) => ok(Math.abs(a - b) <= tol, `${label} (${a.toFixed(2)})`);

console.log('\nVANACLASH speedometer display checks\n');

const DT = 1 / 60;

/* ---------------------------------------------- continuous ramp, no lag */
{
  const sp = new Speedometer();
  let target = 0;
  let maxGap = 0;
  let reached35At = null;
  for (let i = 0; i < 90; i++) {
    target = Math.min(35, target + 150 * DT); // walk acceleration
    const shown = sp.update(DT, target);
    maxGap = Math.max(maxGap, Math.abs(shown - target));
    if (target >= 35 && reached35At === null) reached35At = i;
  }
  ok(maxGap < 0.001, `ramp is followed frame-for-frame (max gap ${maxGap.toFixed(3)})`);
  near(sp.display, 35, 0.001, 'walk readout lands on 35');
  ok(reached35At !== null, 'reaches 35 at the same moment the controller does');
  ok(Number(sp.display.toFixed(1)) === 35, `formats to one decimal (${sp.display.toFixed(1)})`);
}

/* ------------------------------------------------------- teleport: up */
{
  const sp = new Speedometer();
  sp.snap(35);

  // the dash pins the controller at 105 in a single tick
  const first = sp.update(DT, 105);
  ok(first < 60, `dash does not snap the readout (${first.toFixed(1)} after one frame)`);
  ok(first > 35, 'readout starts moving immediately');

  let frames = 1;
  let prev = first;
  let monotonic = true;
  let sawMiddle = false;
  while (frames < 60) {
    const shown = sp.update(DT, 105);
    frames++;
    if (shown < prev - 1e-6) monotonic = false;
    prev = shown;
    if (shown > 60 && shown < 100) sawMiddle = true;
    if (!sp.settling) break;
  }
  ok(monotonic, 'digits count upward, never jump backwards');
  ok(sawMiddle, 'passes through intermediate values');
  near(sp.display, 105, 0.001, 'settles exactly on 105');
  near(frames * DT, SPEED_SWEEP, 0.04, `sweep takes ${SPEED_SWEEP}s`);
}

/* ----------------------------------------------------- teleport: down */
{
  const sp = new Speedometer();
  sp.snap(105);
  const first = sp.update(DT, 81); // dash jump
  ok(first > 95, `dash jump eases down instead of snapping (${first.toFixed(1)})`);
  for (let i = 0; i < 40; i++) sp.update(DT, 81);
  near(sp.display, 81, 0.001, 'settles exactly on 81');
}

/* ------------------------------------------- +2 hop ticks through cleanly */
{
  const sp = new Speedometer();
  sp.snap(37);
  for (let i = 0; i < 20; i++) sp.update(DT, 39); // one hop: +2
  near(sp.display, 39, 0.01, 'hop readout arrives at the new value');
  ok(sp.display <= 39.0001, 'never overshoots the true speed');
}

/* ------------------------------------------------------------- snapping */
{
  const sp = new Speedometer();
  sp.snap(0);
  const shown = sp.update(DT, 0);
  ok(shown === 0, 'respawn snaps to zero');
}

console.log(`\n${checks - failures}/${checks} checks passed\n`);
if (failures > 0) process.exit(1);
