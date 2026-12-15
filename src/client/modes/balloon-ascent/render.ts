/** Drawing for 🎈 balloon-ascent. Reads the simulation, never changes it. */

import type { Viewport } from "../../engine/contract";
import { clamp, smoothstep } from "../../engine/drift";
import { drawEmoji, drawNameTag, easeCamera } from "../../engine/draw";
import type { Balloon } from "./engine";
import { BALLOON_RADIUS, SKY_WIDTH, type Sky } from "./sky";

/** How long a balloon takes to rocket out of sight once it breaks the tape. */
const BLAST_OFF_MS = 800;
const STAR_COUNT = 60;
/** Ground shown below the launchpad, and sky shown above the tape. */
const BELOW_PAD = 110;
const ABOVE_TAPE = 170;

export function createRenderer(scene: {
  sky: Sky;
  balloons: Balloon[];
  elapsedMs(): number;
  layer(): number;
  atmosphere(): number;
  lightning(): boolean;
}) {
  const { sky, balloons } = scene;
  /** The altitude at the top of the view. Altitude a is drawn at y = -a. */
  let cameraTop: number | null = null;

  function drawBackdrop(ctx: CanvasRenderingContext2D, viewport: Viewport) {
    const air = scene.atmosphere();
    const backdrop = sky.backdropAt(air);
    const wash = ctx.createLinearGradient(0, 0, 0, viewport.height);
    wash.addColorStop(0, backdrop.top);
    wash.addColorStop(1, backdrop.bottom);
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    // A low sun through the sunset, then stars as the air thins.
    const dusk = smoothstep(0.42, 0.6, air) * (1 - smoothstep(0.74, 0.9, air));
    if (dusk > 0.01) {
      const sun = ctx.createRadialGradient(viewport.width * 0.72, viewport.height * 0.82, 4, viewport.width * 0.72, viewport.height * 0.82, viewport.width * 0.45);
      sun.addColorStop(0, `rgba(255,236,170,${(0.95 * dusk).toFixed(3)})`);
      sun.addColorStop(0.18, `rgba(255,170,90,${(0.55 * dusk).toFixed(3)})`);
      sun.addColorStop(1, "rgba(255,150,80,0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, viewport.width, viewport.height);
    }
    const night = smoothstep(0.7, 1, air);
    if (night > 0.01) {
      for (let i = 0; i < STAR_COUNT; i++) {
        const twinkle = 0.55 + 0.45 * Math.sin(scene.elapsedMs() / 400 + i * 1.7);
        ctx.fillStyle = `rgba(255,255,255,${(night * twinkle).toFixed(3)})`;
        ctx.fillRect((i * 197.3) % viewport.width, (i * 61.7) % viewport.height, i % 5 === 0 ? 2 : 1.2, i % 5 === 0 ? 2 : 1.2);
      }
    }
  }

  function drawLaunchpad(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = "#2A3B2E";
    ctx.fillRect(0, BALLOON_RADIUS + 22, SKY_WIDTH, BELOW_PAD + 200);
    ctx.fillStyle = "#3B2930";
    ctx.fillRect(34, BALLOON_RADIUS + 16, SKY_WIDTH - 68, 10);
    ctx.fillStyle = "#CE2C4F";
    ctx.fillRect(34, BALLOON_RADIUS + 16, SKY_WIDTH - 68, 3);
    ctx.font = "900 13px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(248,248,248,.75)";
    ctx.fillText("🚀 LAUNCH PAD", SKY_WIDTH / 2, BALLOON_RADIUS + 36);
  }

  function drawClouds(ctx: CanvasRenderingContext2D, low: number, high: number) {
    for (const cloud of sky.clouds) {
      if (cloud.altitude < low - 60 || cloud.altitude > high + 60) continue;
      ctx.fillStyle = cloud.stormy ? "rgba(38,28,52,.62)" : "rgba(255,255,255,.7)";
      for (const [dx, dy, size] of [[0, 0, 1], [-0.7, 0.18, 0.7], [0.7, 0.2, 0.75], [0.15, -0.35, 0.72]] as const) {
        ctx.beginPath();
        ctx.ellipse(cloud.x + dx * cloud.size, -cloud.altitude + dy * cloud.size, cloud.size * size, cloud.size * size * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** A thermal: a warm shaft with chevrons climbing it. */
  function drawThermals(ctx: CanvasRenderingContext2D, low: number, high: number, now: number) {
    for (const thermal of sky.thermals) {
      const from = Math.max(thermal.from, low);
      const to = Math.min(thermal.to, high);
      if (from >= to) continue;
      const x = thermal.xAt(now);
      const shaft = ctx.createLinearGradient(x - thermal.halfWidth, 0, x + thermal.halfWidth, 0);
      shaft.addColorStop(0, "rgba(255,196,110,0)");
      shaft.addColorStop(0.5, "rgba(255,196,110,.26)");
      shaft.addColorStop(1, "rgba(255,196,110,0)");
      ctx.fillStyle = shaft;
      ctx.fillRect(x - thermal.halfWidth, -to, thermal.halfWidth * 2, to - from);
      ctx.strokeStyle = "rgba(255,226,170,.6)";
      ctx.lineWidth = 1.6;
      const climb = (now / 1000) * 150;
      for (let i = 0; i < 9; i++) {
        const altitude = thermal.from + ((i * 97 + climb) % (thermal.to - thermal.from));
        if (altitude < from || altitude > to) continue;
        const cx = x + (((i * 53) % 50) - 25);
        ctx.beginPath();
        ctx.moveTo(cx - 6, -altitude + 5);
        ctx.lineTo(cx, -altitude - 3);
        ctx.lineTo(cx + 6, -altitude + 5);
        ctx.stroke();
      }
    }
  }

  /** A crosswind: streaks racing across the band the way it blows. */
  function drawCrosswinds(ctx: CanvasRenderingContext2D, low: number, high: number, now: number) {
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    for (const wind of sky.crosswinds) {
      if (wind.to < low || wind.from > high) continue;
      const lap = SKY_WIDTH + 120;
      for (let i = 0; i < 12; i++) {
        const altitude = wind.from + 24 + ((i * 67) % (wind.to - wind.from - 48));
        const travelled = (i * 131 + wind.direction * (now / 1000) * (260 + (i % 4) * 40)) % lap;
        const x = ((travelled + lap) % lap) - 60;
        const length = 34 + (i % 3) * 16;
        ctx.strokeStyle = `rgba(255,255,255,${0.25 + (i % 3) * 0.12})`;
        ctx.beginPath();
        ctx.moveTo(x, -altitude);
        ctx.lineTo(x - wind.direction * length, -altitude);
        ctx.stroke();
      }
    }
  }

  function drawFlocks(ctx: CanvasRenderingContext2D, low: number, high: number, now: number) {
    ctx.strokeStyle = "rgba(24,18,28,.9)";
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    for (const flock of sky.flocks) {
      if (flock.altitude < low - 50 || flock.altitude > high + 50) continue;
      const x = flock.xAt(now);
      for (let i = 0; i < 7; i++) {
        // A loose V, each bird beating its wings out of step.
        const row = Math.ceil(i / 2);
        const bx = x - flock.direction * row * 9 + flock.direction * 14;
        const by = -flock.altitude + (i % 2 === 0 ? 1 : -1) * row * 7;
        const flap = Math.sin(now / 90 + i) * 3.5;
        ctx.beginPath();
        ctx.moveTo(bx - 6, by - 2 + flap);
        ctx.lineTo(bx, by + 1);
        ctx.lineTo(bx + 6, by - 2 + flap);
        ctx.stroke();
      }
    }
  }

  function drawTape(ctx: CanvasRenderingContext2D) {
    const y = -sky.finishAltitude;
    const size = 10;
    for (let x = 0, i = 0; x < SKY_WIDTH; x += size, i++) {
      ctx.fillStyle = i % 2 === 0 ? "#F8F8F8" : "#CE2C4F";
      ctx.fillRect(x, y - 3, size, 6);
    }
    ctx.font = "900 14px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "#F5B83D";
    ctx.fillText("🏁 성층권 FINISH", SKY_WIDTH / 2, y - 12);
  }

  function drawLayerNames(ctx: CanvasRenderingContext2D) {
    ctx.font = "800 13px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    sky.layers.forEach((layer, i) => {
      const text = `${i + 1} · ${layer.name}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(14,10,12,.45)";
      ctx.strokeText(text, SKY_WIDTH - 12, -layer.from - 20);
      ctx.fillStyle = i === scene.layer() ? "#F5B83D" : "rgba(248,248,248,.6)";
      ctx.fillText(text, SKY_WIDTH - 12, -layer.from - 20);
    });
  }

  function drawBalloon(ctx: CanvasRenderingContext2D, balloon: Balloon, x: number, y: number, now: number, rocketing: boolean) {
    const lean = clamp(balloon.vx / 220, -0.45, 0.45) + balloon.wobble * Math.sin(now / 120 + balloon.phase);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(lean);
    // String, knot, envelope, highlight. The string hangs from the knot.
    ctx.strokeStyle = "rgba(248,248,248,.7)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, BALLOON_RADIUS + 5);
    ctx.quadraticCurveTo(4, BALLOON_RADIUS + 14, -1, BALLOON_RADIUS + 24);
    ctx.stroke();
    if (rocketing || balloon.inThermal) {
      ctx.fillStyle = rocketing ? "rgba(255,176,64,.95)" : "rgba(255,214,140,.7)";
      ctx.beginPath();
      ctx.moveTo(-4, BALLOON_RADIUS + 4);
      ctx.lineTo(0, BALLOON_RADIUS + (rocketing ? 26 : 13) + Math.sin(now / 40) * 3);
      ctx.lineTo(4, BALLOON_RADIUS + 4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = balloon.racer.color;
    ctx.beginPath();
    ctx.moveTo(-3.5, BALLOON_RADIUS + 6);
    ctx.lineTo(0, BALLOON_RADIUS);
    ctx.lineTo(3.5, BALLOON_RADIUS + 6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 0, BALLOON_RADIUS, BALLOON_RADIUS + 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.45)";
    ctx.beginPath();
    ctx.ellipse(-4, -5, 2.6, 4.2, -0.5, 0, Math.PI * 2);
    ctx.fill();
    if (now < balloon.staticUntilMs) {
      ctx.font = "12px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("⚡", BALLOON_RADIUS + 6, -BALLOON_RADIUS);
    }
    ctx.restore();
    drawEmoji(ctx, balloon.racer.emoji, x, y, 12);
  }

  function drawBalloons(ctx: CanvasRenderingContext2D, now: number) {
    for (const balloon of balloons) {
      if (balloon.placedAtMs === null) continue;
      // Through the tape: the balloon lights up and rockets out of sight.
      const blast = (now - balloon.placedAtMs) / BLAST_OFF_MS;
      if (blast >= 1) continue;
      ctx.globalAlpha = 1 - blast * blast;
      drawBalloon(ctx, balloon, balloon.x, -sky.finishAltitude - blast * blast * 420, now, true);
      ctx.globalAlpha = 1;
    }
    const aloft = balloons.filter((balloon) => balloon.slot === null);
    for (const balloon of aloft) drawBalloon(ctx, balloon, balloon.x, -balloon.y, now, false);
    // Names on top of every balloon, so a cluster stays readable.
    for (const balloon of aloft) drawNameTag(ctx, balloon.racer.name, balloon.x, -balloon.y - BALLOON_RADIUS - 5);
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      const scale = viewport.width / SKY_WIDTH;
      const visible = viewport.height / scale;
      const now = scene.elapsedMs();

      // Follow the leader, with the pack still in view below it.
      const heights = balloons.filter((balloon) => balloon.slot === null).map((balloon) => balloon.y).sort((a, b) => b - a);
      const focus = heights.length > 0 ? heights[0]! * 0.6 + heights[Math.floor(heights.length / 2)]! * 0.4 : sky.finishAltitude;
      const lowest = sky.launchAltitude - BELOW_PAD + visible;
      const highest = Math.max(lowest, sky.finishAltitude + ABOVE_TAPE);
      cameraTop = easeCamera(cameraTop, clamp(focus + visible * 0.5, lowest, highest));
      const high = cameraTop + 40;
      const low = cameraTop - visible - 40;

      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      drawBackdrop(ctx, viewport);
      ctx.scale(scale, scale);
      ctx.translate(0, cameraTop);
      drawClouds(ctx, low, high);
      drawThermals(ctx, low, high, now);
      drawCrosswinds(ctx, low, high, now);
      if (low < 60) drawLaunchpad(ctx);
      drawTape(ctx);
      drawLayerNames(ctx);
      drawFlocks(ctx, low, high, now);
      drawBalloons(ctx, now);
      ctx.restore();

      if (scene.lightning()) {
        ctx.fillStyle = "rgba(255,255,255,.28)";
        ctx.fillRect(0, 0, viewport.width, viewport.height);
      }
    },
  };
}
