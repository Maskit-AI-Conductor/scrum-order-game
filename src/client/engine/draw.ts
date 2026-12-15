/** Canvas helpers every Game Mode's drawing shares. */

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

/** Where a camera following a pack should look, eased from where it was. */
export function easeCamera(current: number | null, target: number): number {
  return current === null ? target : current + (target - current) * 0.09;
}
