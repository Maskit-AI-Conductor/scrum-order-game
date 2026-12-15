/** Drawing for 🦆 duck-derby. Reads the simulation, never changes it. */

import type { Viewport } from "../../engine/contract";
import { clamp } from "../../engine/drift";
import { drawEmoji, drawNameTag, easeCamera } from "../../engine/draw";
import { WAKE_LIFE_MS, type Duck } from "./engine";
import { DUCK_RADIUS, RIVER_WIDTH, type River } from "./river";

const BANK = "#1B2A1F";
const BANK_EDGE = "#3E5A3A";
const WATER_DEEP = "#0E3B4D";
const WATER_SHALLOW = "#15566A";
const FOAM = "rgba(235,250,255,";
/** How long a duck takes to drop out of sight over the falls. */
const PLUNGE_MS = 900;
const STREAK_COUNT = 26;

export function createRenderer(scene: { river: River; ducks: Duck[]; elapsedMs(): number; reach(): number }) {
  const { river, ducks } = scene;
  let cameraY: number | null = null;

  function traceBanks(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    const from = Math.max(top, river.startY - 400);
    const to = Math.min(bottom, river.finishY);
    ctx.beginPath();
    for (let y = from; y <= to; y += 12) ctx.lineTo(river.banksAt(y).left, y);
    ctx.lineTo(river.banksAt(to).left, to);
    ctx.lineTo(river.banksAt(to).right, to);
    for (let y = to; y >= from; y -= 12) ctx.lineTo(river.banksAt(y).right, y);
    ctx.closePath();
  }

  function drawWater(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    ctx.fillStyle = BANK;
    ctx.fillRect(0, top, RIVER_WIDTH, bottom - top);
    traceBanks(ctx, top, bottom);
    const water = ctx.createLinearGradient(0, 0, RIVER_WIDTH, 0);
    water.addColorStop(0, WATER_SHALLOW);
    water.addColorStop(0.5, WATER_DEEP);
    water.addColorStop(1, WATER_SHALLOW);
    ctx.fillStyle = water;
    ctx.fill();
    ctx.strokeStyle = BANK_EDGE;
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  /** The jet stream: a pale ribbon with streaks running down it faster than the water around. */
  function drawJet(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    const to = Math.min(bottom, river.finishY);
    ctx.beginPath();
    for (let y = Math.max(top, river.startY - 200); y <= to; y += 14) ctx.lineTo(river.jetAt(y), y);
    ctx.strokeStyle = "rgba(96,200,220,.16)";
    ctx.lineWidth = 62;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.lineWidth = 2;
    const seconds = scene.elapsedMs() / 1000;
    const height = bottom - top;
    for (let i = 0; i < STREAK_COUNT; i++) {
      const inJet = i % 3 !== 0;
      const speed = inJet ? 260 : 120;
      // Each streak loops through the visible stretch, so the water always looks like it is moving.
      const y = top + ((((i * 97.3 + seconds * speed) % height) + height) % height);
      if (y > river.finishY - 6) continue;
      const { left, right } = river.banksAt(y);
      const x = inJet ? river.jetAt(y) + ((i * 37) % 44) - 22 : left + 24 + ((i * 71) % Math.max(1, right - left - 48));
      ctx.strokeStyle = `${FOAM}${inJet ? 0.34 : 0.14})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (river.jetAt(y + 22) - river.jetAt(y)) * (inJet ? 1 : 0), y + (inJet ? 22 : 12));
      ctx.stroke();
    }
  }

  function drawVortices(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    const turn = scene.elapsedMs() / 260;
    for (const vortex of river.vortices) {
      if (vortex.y + vortex.radius < top || vortex.y - vortex.radius > bottom) continue;
      const eye = ctx.createRadialGradient(vortex.x, vortex.y, 2, vortex.x, vortex.y, vortex.radius);
      eye.addColorStop(0, "rgba(4,20,28,.85)");
      eye.addColorStop(1, "rgba(4,20,28,0)");
      ctx.fillStyle = eye;
      ctx.beginPath();
      ctx.arc(vortex.x, vortex.y, vortex.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `${FOAM}.5)`;
      ctx.lineWidth = 1.6;
      for (let arm = 0; arm < 3; arm++) {
        ctx.beginPath();
        for (let step = 0; step <= 22; step++) {
          const along = step / 22;
          const angle = vortex.spin * (turn + along * 4.4) + (arm * Math.PI * 2) / 3;
          const radius = 4 + along * (vortex.radius - 8);
          ctx.lineTo(vortex.x + Math.cos(angle) * radius, vortex.y + Math.sin(angle) * radius);
        }
        ctx.stroke();
      }
    }
  }

  function drawObstacles(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    ctx.lineCap = "round";
    for (const obstacle of river.obstacles) {
      const { a, b, radius } = obstacle;
      if (Math.max(a.y, b.y) + radius < top || Math.min(a.y, b.y) - radius > bottom) continue;
      if (obstacle.kind === "rock") {
        ctx.fillStyle = "#5C6670";
        ctx.beginPath();
        ctx.arc(a.x, a.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#8A949C";
        ctx.beginPath();
        ctx.arc(a.x - radius * 0.25, a.y - radius * 0.3, radius * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `${FOAM}.45)`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(a.x, a.y, radius + 3, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
        continue;
      }
      ctx.strokeStyle = "#3A2413";
      ctx.lineWidth = radius * 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = "#8A5A2E";
      ctx.lineWidth = radius * 2 - 5;
      ctx.stroke();
      ctx.strokeStyle = "rgba(58,36,19,.6)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x + (b.x - a.x) * 0.15, a.y + (b.y - a.y) * 0.15 - 2);
      ctx.lineTo(a.x + (b.x - a.x) * 0.85, a.y + (b.y - a.y) * 0.85 - 2);
      ctx.stroke();
    }
  }

  function drawFalls(ctx: CanvasRenderingContext2D, bottom: number) {
    if (bottom < river.finishY - 20) return;
    const { left, right } = river.banksAt(river.finishY);
    const sheet = ctx.createLinearGradient(0, river.finishY, 0, river.bottomY);
    sheet.addColorStop(0, "#BFE9F5");
    sheet.addColorStop(0.35, "#3C8FA8");
    sheet.addColorStop(1, "#0A2430");
    ctx.fillStyle = sheet;
    ctx.fillRect(left, river.finishY, right - left, river.bottomY - river.finishY);
    const fall = (scene.elapsedMs() / 1000) * 420;
    ctx.strokeStyle = `${FOAM}.5)`;
    ctx.lineWidth = 2;
    for (let x = left + 8, i = 0; x < right - 4; x += 13, i++) {
      const y = river.finishY + ((i * 53 + fall) % 240);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 34);
      ctx.stroke();
    }
    // The lip, where a duck is placed.
    ctx.fillStyle = `${FOAM}.95)`;
    ctx.fillRect(left, river.finishY - 3, right - left, 6);
    ctx.font = "900 14px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "#F5B83D";
    ctx.fillText("🏁 폭포 FINISH", (left + right) / 2, river.finishY - 10);
  }

  function drawReachNames(ctx: CanvasRenderingContext2D) {
    ctx.font = "800 13px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    river.reaches.forEach((reach, i) => {
      ctx.fillStyle = i === scene.reach() ? "rgba(245,184,61,.9)" : "rgba(248,248,248,.28)";
      ctx.fillText(`${i + 1} · ${reach.name}`, RIVER_WIDTH - 12, reach.y + 20);
    });
  }

  function drawWakes(ctx: CanvasRenderingContext2D, now: number) {
    ctx.lineWidth = 1.3;
    for (const duck of ducks) {
      if (duck.slot !== null) continue;
      for (const ripple of duck.wake) {
        const age = clamp((now - ripple.bornMs) / WAKE_LIFE_MS, 0, 1);
        ctx.strokeStyle = `${FOAM}${(0.5 * (1 - age)).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(ripple.x, ripple.y, DUCK_RADIUS * (0.7 + age * 1.5), DUCK_RADIUS * (0.4 + age * 0.8), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  function drawDuck(ctx: CanvasRenderingContext2D, duck: Duck, x: number, y: number, size: number) {
    const heading = Math.atan2(duck.vy, duck.vx || 0.001);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.rotate(heading);
    // Tail, body, head and bill, pointing the way it is drifting.
    ctx.fillStyle = duck.racer.color;
    ctx.beginPath();
    ctx.moveTo(-DUCK_RADIUS - 5, 0);
    ctx.lineTo(-DUCK_RADIUS + 2, -4);
    ctx.lineTo(-DUCK_RADIUS + 2, 4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, DUCK_RADIUS + 1, DUCK_RADIUS - 1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#F2814C";
    ctx.beginPath();
    ctx.moveTo(DUCK_RADIUS + 6, 0);
    ctx.lineTo(DUCK_RADIUS, -2.6);
    ctx.lineTo(DUCK_RADIUS, 2.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawEmoji(ctx, duck.racer.emoji, x, y, 11 * size);
  }

  function drawDucks(ctx: CanvasRenderingContext2D, now: number) {
    for (const duck of ducks) {
      if (duck.placedAtMs === null) continue;
      // Over the lip: dropping, shrinking, gone.
      const plunge = (now - duck.placedAtMs) / PLUNGE_MS;
      if (plunge >= 1) continue;
      ctx.globalAlpha = 1 - plunge;
      drawDuck(ctx, duck, duck.x, river.finishY + plunge * plunge * 230, 1 - plunge * 0.55);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = `${FOAM}${(0.8 * (1 - plunge)).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(duck.x, river.finishY + 4, 6 + plunge * 26, Math.PI, Math.PI * 2);
      ctx.stroke();
    }
    const afloat = ducks.filter((duck) => duck.slot === null);
    for (const duck of afloat) drawDuck(ctx, duck, duck.x, duck.y, 1);
    // Names on top of every duck, so a raft of them stays readable.
    for (const duck of afloat) drawNameTag(ctx, duck.racer.name, duck.x, duck.y - DUCK_RADIUS - 3);
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      const scale = viewport.width / RIVER_WIDTH;
      const visible = viewport.height / scale;
      const now = scene.elapsedMs();

      // Follow the leader, with the raft still in view behind it.
      const depths = ducks.filter((duck) => duck.slot === null).map((duck) => duck.y).sort((a, b) => b - a);
      const focus = depths.length > 0 ? depths[0]! * 0.6 + depths[Math.floor(depths.length / 2)]! * 0.4 : river.finishY;
      const lowest = river.bottomY - visible;
      const highest = Math.min(river.startY - 90, lowest);
      cameraY = easeCamera(cameraY, clamp(focus - visible * 0.5, highest, Math.max(highest, lowest)));

      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      ctx.scale(scale, scale);
      ctx.translate(0, -cameraY);
      const top = cameraY - 40;
      const bottom = cameraY + visible + 40;
      drawWater(ctx, top, bottom);
      drawJet(ctx, top, bottom);
      drawFalls(ctx, bottom);
      drawVortices(ctx, top, bottom);
      drawReachNames(ctx);
      drawWakes(ctx, now);
      drawObstacles(ctx, top, bottom);
      drawDucks(ctx, now);
      ctx.restore();
    },
  };
}
