/** Drawing for 🪜 ghost-ladder. Reads the simulation, never changes it. */

import type { Viewport } from "../../engine/contract";
import { clamp } from "../../engine/drift";
import { drawEmoji, drawNameTag, easeCamera } from "../../engine/draw";
import type { Runner } from "./engine";
import { LADDER_WIDTH, pointAt, type Ladder, type Rung } from "./ladder";

const RUNNER_RADIUS = 11;
/** Ladder shown above the start line. */
const ABOVE_START = 70;
/**
 * The slots stay pinned this far above the bottom of the view until the foot of the ladder scrolls
 * in: room for whoever has landed to stand under their slot, clear of the shell's commentary line.
 */
const SLOT_SHELF = 150;
const SLOT_HEIGHT = 30;
/** Clear ladder between the last stretch and the slots. */
const SLOT_DROP = RUNNER_RADIUS + 4;
/** How much of the route behind a runner glows, and how long a lifted fog or a fresh bridge takes to settle. */
const TRAIL = 150;
const REVEAL_MS = 500;
const FOG_RADIUS = 13;

export function createRenderer(scene: { ladder: Ladder; runners: Runner[]; elapsedMs(): number }) {
  const { ladder, runners } = scene;
  /** The depth at the top of the view. */
  let cameraTop: number | null = null;
  const slotWidth = Math.min(54, (ladder.columns[1] ?? LADDER_WIDTH) - ladder.columns[0]! - 4);

  function drawBackdrop(ctx: CanvasRenderingContext2D, viewport: Viewport) {
    const wash = ctx.createLinearGradient(0, 0, 0, viewport.height);
    wash.addColorStop(0, "#1B1016");
    wash.addColorStop(1, "#0E0A0C");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, viewport.width, viewport.height);
  }

  function drawRails(ctx: CanvasRenderingContext2D) {
    ctx.strokeStyle = "rgba(248,248,248,.2)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const x of ladder.columns) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ladder.depth);
      ctx.stroke();
    }
    ctx.font = "900 13px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "rgba(248,248,248,.7)";
    ctx.fillText("🪜 START", LADDER_WIDTH / 2, -34);
  }

  /** An escalator: a lit shaft with chevrons running down it. */
  function drawEscalators(ctx: CanvasRenderingContext2D, top: number, bottom: number, now: number) {
    for (const escalator of ladder.escalators) {
      if (escalator.to < top || escalator.from > bottom) continue;
      const x = ladder.columns[escalator.column]!;
      ctx.fillStyle = "rgba(43,181,160,.22)";
      ctx.fillRect(x - 8, escalator.from, 16, escalator.to - escalator.from);
      ctx.strokeStyle = "rgba(120,240,220,.9)";
      ctx.lineWidth = 2;
      const length = escalator.to - escalator.from;
      for (let i = 0; i < 4; i++) {
        const y = escalator.from + ((i * (length / 4) + (now / 1000) * 90) % length);
        ctx.beginPath();
        ctx.moveTo(x - 5, y - 4);
        ctx.lineTo(x, y + 2);
        ctx.lineTo(x + 5, y - 4);
        ctx.stroke();
      }
    }
  }

  function drawFog(ctx: CanvasRenderingContext2D, x: number, y: number, alpha: number) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "rgba(190,180,200,.3)";
    for (const [dx, dy, size] of [[0, 0, 1], [-0.8, 0.15, 0.7], [0.8, 0.1, 0.75]] as const) {
      ctx.beginPath();
      ctx.arc(x + dx * FOG_RADIUS, y + dy * FOG_RADIUS, FOG_RADIUS * size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = "900 15px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#F8F8F8";
    ctx.fillText("?", x, y + 1);
    ctx.globalAlpha = 1;
  }

  /** A rung: ? fog until reached, then a bridge that lights up as it is crossed, or nothing. */
  function drawRung(ctx: CanvasRenderingContext2D, rung: Rung, now: number) {
    const from = ladder.columns[rung.left]!;
    const to = ladder.columns[rung.left + 1]!;
    const middle = (from + to) / 2;
    if (rung.revealedAtMs === null) return drawFog(ctx, middle, rung.y, 1);
    const lifted = clamp((now - rung.revealedAtMs) / REVEAL_MS, 0, 1);
    if (rung.bridge) {
      const lit = rung.crossedAtMs === null ? 0 : 1 - 0.6 * clamp((now - rung.crossedAtMs) / 1200, 0, 1);
      ctx.strokeStyle = rung.crossedAtMs === null ? "rgba(248,248,248,.75)" : "#F5B83D";
      ctx.shadowColor = "#F5B83D";
      ctx.shadowBlur = 14 * lit;
      ctx.lineWidth = 4 + 2 * lit;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(from, rung.y);
      ctx.lineTo(from + (to - from) * lifted, rung.y);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    if (lifted < 1) drawFog(ctx, middle, rung.y - lifted * 10, 1 - lifted);
  }

  function drawSlots(ctx: CanvasRenderingContext2D, shelf: number) {
    ladder.columns.forEach((x, column) => {
      const slot = ladder.slots[column]!;
      const taken = runners.some((runner) => runner.slot === slot);
      ctx.fillStyle = taken ? "#CE2C4F" : "rgba(58,36,44,.95)";
      ctx.strokeStyle = slot === 1 ? "#F5B83D" : "rgba(248,248,248,.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(x - slotWidth / 2, shelf, slotWidth, SLOT_HEIGHT);
      ctx.fill();
      ctx.stroke();
      ctx.font = `900 ${slotWidth < 40 ? 11 : 13}px Pretendard, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = slot === 1 && !taken ? "#F5B83D" : "#F8F8F8";
      ctx.fillText(`${slot}번`, x, shelf + SLOT_HEIGHT / 2 + 1);
    });
  }

  /** The stretch of route just behind a runner, glowing in its colour. */
  function drawTrail(ctx: CanvasRenderingContext2D, runner: Runner) {
    ctx.strokeStyle = runner.racer.color;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(runner.x, runner.y);
    const from = Math.max(0, runner.travelled - TRAIL);
    for (const leg of [...runner.route.legs].reverse()) {
      if (leg.startsAt >= runner.travelled) continue;
      if (leg.startsAt <= from) {
        const tail = pointAt(runner.route, from);
        ctx.lineTo(tail.x, tail.y);
        break;
      }
      ctx.lineTo(leg.from.x, leg.from.y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawRunner(ctx: CanvasRenderingContext2D, runner: Runner, y: number) {
    if (runner.slot === null && runner.leg.escalator) {
      ctx.fillStyle = "rgba(120,240,220,.35)";
      ctx.beginPath();
      ctx.ellipse(runner.x, y - 12, RUNNER_RADIUS * 0.8, RUNNER_RADIUS * 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = runner.racer.color;
    ctx.strokeStyle = "rgba(255,255,255,.8)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(runner.x, y, RUNNER_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    drawEmoji(ctx, runner.racer.emoji, runner.x, y, 12);
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      const scale = viewport.width / LADDER_WIDTH;
      const visible = viewport.height / scale;
      const now = scene.elapsedMs();

      // Follow the leader, with the pack still in view above it.
      const depths = runners.filter((runner) => runner.slot === null).map((runner) => runner.y).sort((a, b) => b - a);
      const focus = depths.length > 0 ? depths[0]! * 0.55 + depths[Math.floor(depths.length / 2)]! * 0.45 : ladder.depth;
      const lowest = Math.max(-ABOVE_START, ladder.depth + SLOT_DROP + SLOT_SHELF - visible);
      cameraTop = easeCamera(cameraTop, clamp(focus - visible * 0.45, -ABOVE_START, lowest));
      const top = cameraTop - 40;
      const bottom = cameraTop + visible + 40;
      // The slots wait at the foot of the ladder, and show at the foot of the view until it gets there.
      const shelf = Math.min(ladder.depth + SLOT_DROP, cameraTop + visible - SLOT_SHELF);

      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      drawBackdrop(ctx, viewport);
      ctx.scale(scale, scale);
      ctx.translate(0, -cameraTop);
      drawRails(ctx);
      drawEscalators(ctx, top, bottom, now);
      for (const rung of ladder.rungs) if (rung.y > top && rung.y < bottom) drawRung(ctx, rung, now);
      const running = runners.filter((runner) => runner.slot === null);
      for (const runner of running) drawTrail(ctx, runner);
      drawSlots(ctx, shelf);
      for (const runner of runners) {
        if (runner.slot !== null) drawRunner(ctx, runner, shelf + SLOT_HEIGHT + RUNNER_RADIUS + 4);
      }
      for (const runner of running) drawRunner(ctx, runner, runner.y);
      // Names on top of every runner, so a cluster stays readable.
      for (const runner of runners) {
        const y = runner.slot === null ? runner.y - RUNNER_RADIUS - 4 : shelf + SLOT_HEIGHT + RUNNER_RADIUS * 2 + 18;
        drawNameTag(ctx, runner.racer.name, runner.x, y);
      }
      ctx.restore();
    },
  };
}
