/** Drawing for 🧊 ice-bumper, seen from above. Reads the simulation, never changes it. */

import type { Viewport } from "../../engine/contract";
import { drawPersonLabel } from "../../engine/draw";
import { clamp } from "../../engine/drift";
import { DASH_STREAK_MS, STONE_RADIUS, type Stone } from "./engine";
import { HOLE_RADIUS, OUTER_RADIUS, RING_WIDTH, SECTOR_ANGLE, type Rink, type Tile } from "./rink";

/** The rule every frame carries: this is the one Game Mode where going out first means speaking first. */
const RULE_BADGE = "⚠️ 먼저 떨어지면 1번 발언 · 최후 생존자가 마지막 발언";

/** Screen space kept clear: the rule badge above the rink, the shell's commentary line below it. */
const HEADER = 46;
const FOOTER = 58;
const RINK_PADDING = 22;
const SPLASH_MS = 700;
const SINK_MS = 450;
const ICE = ["#D9F3FF", "#BFE8FB"] as const;

function traceTile(ctx: CanvasRenderingContext2D, tile: Tile, inset = 0) {
  const inner = HOLE_RADIUS + tile.ring * RING_WIDTH + inset;
  const outer = inner + RING_WIDTH - inset * 2;
  const from = tile.sector * SECTOR_ANGLE + inset / outer;
  const to = (tile.sector + 1) * SECTOR_ANGLE - inset / outer;
  ctx.beginPath();
  ctx.arc(0, 0, outer, from, to);
  ctx.arc(0, 0, inner, to, from, true);
  ctx.closePath();
}

export function createRenderer(scene: { rink: Rink; stones: Stone[]; elapsedMs(): number }) {
  const { rink, stones } = scene;

  function drawWater(ctx: CanvasRenderingContext2D, viewport: Viewport) {
    const water = ctx.createRadialGradient(viewport.width / 2, viewport.height / 2, 20, viewport.width / 2, viewport.height / 2, Math.max(viewport.width, viewport.height) * 0.7);
    water.addColorStop(0, "#0B2A45");
    water.addColorStop(1, "#061321");
    ctx.fillStyle = water;
    ctx.fillRect(0, 0, viewport.width, viewport.height);
  }

  function drawIce(ctx: CanvasRenderingContext2D) {
    const now = scene.elapsedMs();
    for (const tile of rink.tiles) {
      const state = rink.stateOf(tile, now);
      if (state === "gone") {
        // A fallen tile sinks out of sight rather than vanishing.
        const sunk = (now - tile.fallsAtMs) / SINK_MS;
        if (sunk >= 1) continue;
        ctx.globalAlpha = (1 - sunk) * 0.5;
        ctx.fillStyle = "#7FB7D6";
        traceTile(ctx, tile, 1 + sunk * 6);
        ctx.fill();
        ctx.globalAlpha = 1;
        continue;
      }
      ctx.fillStyle = ICE[(tile.ring + tile.sector) % 2]!;
      traceTile(ctx, tile, 0.6);
      ctx.fill();
      if (state === "cracking") {
        // The warning: the tile reddens and blinks faster as its fall comes.
        const urgency = clamp((now - tile.cracksAtMs) / Math.max(1, tile.fallsAtMs - tile.cracksAtMs), 0, 1);
        const blink = 0.5 + 0.5 * Math.sin(now / (130 - urgency * 80));
        ctx.fillStyle = `rgba(206,44,79,${(0.25 + urgency * 0.45) * (0.6 + blink * 0.4)})`;
        ctx.fill();
        const centre = HOLE_RADIUS + (tile.ring + 0.5) * RING_WIDTH;
        const angle = (tile.sector + 0.5) * SECTOR_ANGLE;
        ctx.strokeStyle = "rgba(20,40,60,.75)";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (const [da, dr] of [[-0.4, -0.45], [0.1, -0.05], [-0.15, 0.2], [0.38, 0.45]] as const) {
          ctx.lineTo(Math.cos(angle + da * SECTOR_ANGLE) * (centre + dr * RING_WIDTH), Math.sin(angle + da * SECTOR_ANGLE) * (centre + dr * RING_WIDTH));
        }
        ctx.stroke();
      }
    }
  }

  function drawStone(ctx: CanvasRenderingContext2D, stone: Stone) {
    const now = scene.elapsedMs();
    const { x, y } = stone;
    if (now - stone.dashedAtMs < DASH_STREAK_MS) {
      const fade = 1 - (now - stone.dashedAtMs) / DASH_STREAK_MS;
      ctx.strokeStyle = stone.racer.color;
      ctx.globalAlpha = fade * 0.7;
      ctx.lineWidth = STONE_RADIUS * 1.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x - stone.vx * 7, y - stone.vy * 7);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = "rgba(6,19,33,.35)";
    ctx.beginPath();
    ctx.arc(x + 1.5, y + 2.5, STONE_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    // Granite body, with the handle in the person's colour.
    const granite = ctx.createRadialGradient(x - 4, y - 4, 1, x, y, STONE_RADIUS);
    granite.addColorStop(0, "#F1F3F5");
    granite.addColorStop(1, "#8B939C");
    ctx.fillStyle = granite;
    ctx.beginPath();
    ctx.arc(x, y, STONE_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#4A525A";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = stone.racer.color;
    ctx.beginPath();
    ctx.arc(x, y, STONE_RADIUS * 0.68, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSplash(ctx: CanvasRenderingContext2D, stone: Stone) {
    const age = (scene.elapsedMs() - (stone.fellAtMs ?? 0)) / SPLASH_MS;
    if (age >= 1) return;
    ctx.strokeStyle = `rgba(217,243,255,${1 - age})`;
    ctx.lineWidth = 2.5 * (1 - age);
    for (const ring of [0.6, 1]) {
      ctx.beginPath();
      ctx.arc(stone.x, stone.y, STONE_RADIUS * (0.6 + age * 2.4 * ring), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawBadge(ctx: CanvasRenderingContext2D, viewport: Viewport) {
    const sliding = stones.filter((stone) => stone.alive).length;
    ctx.font = "800 12.5px Pretendard, system-ui, sans-serif";
    const width = Math.min(viewport.width - 16, 372);
    ctx.fillStyle = "#F5B83D";
    ctx.beginPath();
    ctx.roundRect((viewport.width - width) / 2, 8, width, 28, 14);
    ctx.fill();
    ctx.fillStyle = "#1A1315";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(RULE_BADGE, viewport.width / 2, 22.5, width - 20);
    ctx.font = "800 12px Pretendard, system-ui, sans-serif";
    ctx.fillStyle = "#D9F3FF";
    ctx.textAlign = "right";
    ctx.fillText(`생존 ${sliding} / ${stones.length}`, viewport.width - 12, 50);
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      const room = Math.max(1, Math.min(viewport.width, viewport.height - HEADER - FOOTER));
      const scale = room / ((OUTER_RADIUS + RINK_PADDING) * 2);
      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      drawWater(ctx, viewport);
      ctx.translate(viewport.width / 2, HEADER + (viewport.height - HEADER - FOOTER) / 2);
      ctx.scale(scale, scale);
      drawIce(ctx);
      for (const stone of stones) if (!stone.alive) drawSplash(ctx, stone);
      const sliding = stones.filter((stone) => stone.alive);
      for (const stone of sliding) drawStone(ctx, stone);
      // Labels on top of every stone, so a scrum of them stays readable.
      for (const stone of sliding) drawPersonLabel(ctx, stone.racer, stone.x, stone.y, STONE_RADIUS + 2, scale);
      ctx.restore();
      drawBadge(ctx, viewport);
    },
  };
}
