/** Drawing for 🎯 plinko-drop. Reads the simulation, never changes it. */

import type { Viewport } from "../../engine/contract";
import { drawEmoji, drawGlassMarble, drawPersonLabel, traceBody } from "../../engine/draw";
import type { Stallable } from "../../engine/marble-kit";
import { BALL_RADIUS, BOARD_WIDTH, PEG_RADIUS, type Board } from "./board";
import { PEG_GLOW_MS, type Ball } from "./engine";

const BRASS = "#E8B84A";
const BRASS_LIT = "#FFF3C4";
const BRASS_DARK = "#8A6420";
const FILL: Readonly<Record<string, string>> = { wall: "#171013", funnel: "#3B2930", gate: "#6E1529" };
/** Screen space left clear at the bottom for the shell's commentary line. */
const FOOTER = 58;
const TRAY_Y = 26;

export function createRenderer(scene: {
  board: Board;
  balls: Ball[];
  /** The unnamed warm-up balls on the board right now. */
  warmUps: readonly Stallable[];
  pegHitAt: ReadonlyMap<number, number>;
  elapsedMs(): number;
}) {
  const { board, balls } = scene;

  function drawBoard(ctx: CanvasRenderingContext2D) {
    const now = scene.elapsedMs();
    for (const body of board.bodies) {
      if (body.label === "peg") {
        const glow = Math.max(0, 1 - (now - (scene.pegHitAt.get(body.id) ?? -Infinity)) / PEG_GLOW_MS);
        ctx.fillStyle = glow > 0 ? BRASS_LIT : BRASS;
        ctx.shadowColor = BRASS;
        ctx.shadowBlur = 4 + glow * 12;
        ctx.beginPath();
        ctx.arc(body.position.x, body.position.y, PEG_RADIUS + glow * 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        continue;
      }
      const turning = body.label === "bell" || body.label === "windmill";
      ctx.fillStyle = turning ? BRASS : (FILL[body.label] ?? "#3B2930");
      traceBody(ctx, body);
      ctx.fill();
      if (body.label !== "wall") {
        ctx.strokeStyle = turning ? BRASS_LIT : "#CE2C4F";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      if (body.label === "bell") {
        ctx.save();
        ctx.translate(body.position.x, body.position.y);
        ctx.rotate(body.angle);
        drawEmoji(ctx, "🔔", 0, 0, 15);
        ctx.restore();
      } else if (body.label === "windmill") {
        ctx.fillStyle = BRASS_DARK;
        ctx.beginPath();
        ctx.arc(body.position.x, body.position.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawGates(ctx: CanvasRenderingContext2D) {
    const size = 8;
    for (let x = 20, i = 0; x < BOARD_WIDTH - 20; x += size, i++) {
      ctx.fillStyle = i % 2 === 0 ? "#F8F8F8" : "#1A1315";
      ctx.fillRect(x, board.finishY, size, size / 2);
    }
    ctx.font = "900 13px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#F5B83D";
    ctx.fillText("🏁 FINISH", BOARD_WIDTH / 2, board.bottomY - 22);
  }

  /** Everyone still to drop, in the order they wait in. It says nothing about who drops next. */
  function drawTray(ctx: CanvasRenderingContext2D) {
    const waiting = balls.filter((ball) => ball.droppedAtMs === null);
    ctx.fillStyle = "rgba(59,41,48,.85)";
    ctx.strokeStyle = BRASS_DARK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(24, TRAY_Y - 15, BOARD_WIDTH - 48, 30, 15);
    ctx.fill();
    ctx.stroke();
    const pitch = Math.min(40, (BOARD_WIDTH - 90) / Math.max(1, waiting.length));
    const first = BOARD_WIDTH / 2 - ((waiting.length - 1) * pitch) / 2;
    waiting.forEach((ball, i) => {
      // A gentle bob, so the tray reads as people waiting their turn rather than a frozen row.
      const y = TRAY_Y + Math.sin(scene.elapsedMs() / 260 + i * 1.7) * 1.6;
      drawGlassMarble(ctx, first + i * pitch, y, BALL_RADIUS, ball.racer.color);
      drawEmoji(ctx, ball.racer.emoji, first + i * pitch, y);
    });
    for (const x of board.hatches) {
      ctx.fillStyle = BRASS_DARK;
      ctx.fillRect(x - 9, board.dropY - 14, 18, 3);
    }
  }

  function drawBalls(ctx: CanvasRenderingContext2D, scale: number) {
    // Warm-up balls are plain brass and carry no name: nobody mistakes one for a person.
    for (const warmUp of scene.warmUps) drawGlassMarble(ctx, warmUp.body.position.x, warmUp.body.position.y, BALL_RADIUS, BRASS_DARK);
    const falling = balls.filter((ball) => ball.droppedAtMs !== null && ball.slot === null);
    for (const ball of falling) drawGlassMarble(ctx, ball.body.position.x, ball.body.position.y, BALL_RADIUS, ball.racer.color);
    for (const ball of falling) drawPersonLabel(ctx, ball.racer, ball.body.position.x, ball.body.position.y, BALL_RADIUS + 2, scale);
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      // The whole board stays in view: balls are all over it at once, so there is no pack to follow.
      const scale = Math.min(viewport.width / BOARD_WIDTH, Math.max(1, viewport.height - FOOTER) / board.bottomY);
      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      const backdrop = ctx.createLinearGradient(0, 0, 0, viewport.height);
      backdrop.addColorStop(0, "#1D0E13");
      backdrop.addColorStop(1, "#0E0A0C");
      ctx.fillStyle = backdrop;
      ctx.fillRect(0, 0, viewport.width, viewport.height);
      ctx.translate((viewport.width - BOARD_WIDTH * scale) / 2, 0);
      ctx.scale(scale, scale);
      drawGates(ctx);
      drawBoard(ctx);
      drawTray(ctx);
      drawBalls(ctx, scale);
      ctx.restore();
    },
  };
}
