/* Copyright (c) 2026 lemonhub-io; SPDX-License-Identifier: AGPL-3.0-or-later */

import { createEngine } from "../src/game/engine";
import { intersectSeg, parseGrid, project } from "../src/game/geo";

declare const process: { exit(code: number): never };

let t = 0;
(globalThis as unknown as { performance: { now: () => number } }).performance = {
  now: () => t,
};
globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
  t += 4000;
  return setTimeout(() => cb(t), 0) as unknown as number;
};

function wait() {
  return new Promise((r) => setTimeout(r, 20));
}

function layFromCard(g: ReturnType<typeof createEngine>) {
  const { bearing, elevation } = g.getState().clipboard;
  if (bearing == null || elevation == null) throw new Error("no firing solution on card");
  g.setGunBearing(bearing);
  g.setGunElev(elevation);
}

async function main() {
  const g = createEngine();
  g.startDuty();
  let s = g.getState();
  if (s.screen !== "duty") throw new Error("boot");

  // Fire gating: empty breech and unarmed gun must be rejected before a
  // solution exists, without consuming the mission.
  g.fire();
  if (g.getState().lastResult?.kind !== "empty") throw new Error("empty breech not rejected");
  g.selectShell("HE");
  g.setLoadCharges(4);
  g.ram();
  g.fire();
  if (g.getState().lastResult?.kind !== "notArmed") throw new Error("unarmed gun not rejected");

  const tgt = s.missions[0].markers.find((m) => m.id === "t1")!;
  g.mapClick(s.markers.find((m) => m.kind === "nest")!.pos);
  g.mapClick(tgt.pos);
  g.setCalcCharges(4);
  g.copyRange();
  g.calculate();
  g.selectShell("HE");
  g.setLoadCharges(4);
  g.ram();
  layFromCard(g);
  // HE kills at 0.60 km but only reveals at 0.55 km. This offset lands at
  // ~0.57 km: a real kill that used to be reported as a near miss.
  const cardBearing = g.getState().clipboard.bearing!;
  g.setGunBearing(cardBearing + 2.8);
  g.arm();
  g.fire();
  await wait();
  s = g.getState();
  if (s.lastResult?.kind !== "hit") {
    throw new Error("m1 kill reported as " + JSON.stringify(s.lastResult));
  }
  if (s.screen !== "paper") throw new Error("m1 not paper: " + s.screen + " " + JSON.stringify(s.lastResult));
  g.dismissPaper();
  s = g.getState();
  if (s.missions[s.missionIndex].id !== "light") throw new Error("not m2");
  const alfa = s.markers.find((m) => m.id === "alfa")!;
  const bravo = s.markers.find((m) => m.id === "bravo")!;
  const battery = s.missions[1].markers.find((m) => m.id === "battery")!;
  const m2 = s.missions[1];
  const chips = m2.dispatches
    .flatMap((d) => d.chips)
    .filter((c) => c.kind === "bearing" && c.deg != null && c.originId != null);
  const rays = chips.map((c) => {
    const origin = s.markers.find((m) => m.id === c.originId)!;
    return { from: origin.pos, to: project(origin.pos, c.deg ?? 0, 30) };
  });
  const fix = intersectSeg(rays[0].from, rays[0].to, rays[1].from, rays[1].to);
  if (!fix) throw new Error("no fix");
  g.setTool("red");
  g.mapClick(s.markers.find((m) => m.kind === "nest")!.pos);
  g.mapClick(fix);
  g.copyRange();
  g.setCalcCharges(4);
  g.calculate();
  g.selectShell("AP");
  g.setLoadCharges(4);
  g.ram();
  layFromCard(g);
  g.arm();
  g.setGunBearing(g.getState().gunBearing + 25);
  g.fire();
  // Moving the turret while the shell is airborne must not abort the flight.
  layFromCard(g);
  await wait();
  s = g.getState();
  if (s.screen !== "duty") throw new Error("m2 miss did not return to duty: " + s.screen);
  if (s.rammed || s.armed) throw new Error("m2 miss did not unload the gun");
  if (!s.correction || s.correction.applied) throw new Error("m2 miss did not produce a fresh correction");

  // A correction updates the firing card, then still requires calculation,
  // loading, laying, and arming before a corrected second shot.
  g.applyCorrection();
  s = g.getState();
  if (!s.correction?.applied || s.clipboard.elevation != null) {
    throw new Error("m2 correction did not clear the old firing solution");
  }
  g.calculate();
  g.ram();
  layFromCard(g);
  g.arm();
  g.fire();
  await wait();
  s = g.getState();
  if (s.screen !== "paper") throw new Error("m2 retry not paper: " + s.screen + " " + JSON.stringify(s.lastResult));
  g.dismissPaper();
  s = g.getState();
  if (s.missions[s.missionIndex].id !== "white") throw new Error("not m3");
  const city = parseGrid("N", 8, 5, 5);
  g.setTool("red");
  g.mapClick(s.markers.find((m) => m.kind === "nest")!.pos);
  g.mapClick(city);
  g.copyRange();
  g.setCalcCharges(5);
  g.calculate();
  g.selectShell("PRPG");
  g.setLoadCharges(5);
  g.ram();
  layFromCard(g);
  g.arm();
  g.fire();
  await wait();
  s = g.getState();
  if (s.endingId !== "celebration") {
    throw new Error("ending " + s.endingId + " " + JSON.stringify(s.lastResult) + " " + s.screen);
  }
  console.log("closed loop ok:", alfa.id, bravo.id, battery.id, s.endingId);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
