/** Canvas helpers every Game Mode's drawing shares. */

import type Matter from "matter-js";

const EMOJI_FONT = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";

/** A person's emoji centred on (x, y). */
export function drawEmoji(ctx: CanvasRenderingContext2D, emoji: string, x: number, y: number, size = 11) {
  ctx.font = `${size}px ${EMOJI_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#F8F8F8";
  ctx.fillText(emoji, x, y + 0.5);
}

/** A person's name, outlined so it reads over any scenery. `y` is the text's bottom edge. */
export function drawNameTag(ctx: CanvasRenderingContext2D, name: string, x: number, y: number) {
  ctx.font = "700 9.5px Pretendard, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(14,10,12,.85)";
  ctx.strokeText(name, x, y);
  ctx.fillStyle = "#F8F8F8";
  ctx.fillText(name, x, y);
}

/**
 * A person's emoji on (x, y) with their name `clearance` above it. Inside a scene drawn at
 * `scale` below 1 the name is drawn back at screen size, so it stays readable when a whole
 * board or rink is fitted into view.
 */
export function drawPersonLabel(
  ctx: CanvasRenderingContext2D,
  person: { emoji: string; name: string },
  x: number,
  y: number,
  clearance: number,
  scale: number,
) {
  const zoom = Math.max(1, 1 / scale);
  ctx.save();
  ctx.translate(x, y);
  drawEmoji(ctx, person.emoji, 0, 0);
  ctx.scale(zoom, zoom);
  drawNameTag(ctx, person.name, 0, -clearance / zoom);
  ctx.restore();
}

/** Where a camera following a pack should look, eased from where it was. */
export function easeCamera(current: number | null, target: number): number {
  return current === null ? target : current + (target - current) * 0.09;
}

/** Traces a body's outline as the current path. */
export function traceBody(ctx: CanvasRenderingContext2D, body: Matter.Body) {
  const vertices = body.vertices;
  ctx.beginPath();
  ctx.moveTo(vertices[0]!.x, vertices[0]!.y);
  for (let i = 1; i < vertices.length; i++) ctx.lineTo(vertices[i]!.x, vertices[i]!.y);
  ctx.closePath();
}

/** A glass marble in a person's colour, centred on (x, y). */
export function drawGlassMarble(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
  const glass = ctx.createRadialGradient(x - radius * 0.38, y - radius * 0.38, 1, x, y, radius);
  glass.addColorStop(0, "#FFFFFF");
  glass.addColorStop(0.35, color);
  glass.addColorStop(1, "rgba(0,0,0,.55)");
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = glass;
  ctx.globalAlpha = 0.75;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "rgba(255,255,255,.7)";
  ctx.lineWidth = 1;
  ctx.stroke();
}
