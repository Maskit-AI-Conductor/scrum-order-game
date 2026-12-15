/** Drawing for 🏇 track-sprint. Reads the simulation, never changes it. */

import type { Viewport } from "../../engine/contract";
import { clamp } from "../../engine/drift";
import { drawEmoji, drawNameTag, easeCamera } from "../../engine/draw";
import type { PhotoFinish, Sprinter } from "./engine";
import { SPURT_FROM, TRACK_METRES, type Zone } from "./track";

/** How much track the view shows: it widens to keep a strung-out pack in sight. */
const VIEW_METRES = { min: 190, max: 320 };
/** Where across the view the leader and the back-marker are held. */
const LEADER_AT = 0.72;
const BACK_MARKER_AT = 0.1;
/** Track shown before the start line and past the finish. */
const BEFORE_START = 14;
const PAST_FINISH = 26;
/** Screen space above the track for the track map, the stands and the distance markers. */
const STANDS = 132;
/** Screen space below it, clear of the shell's commentary line. */
const APRON = 90;
const MAP_INSET = 22;
const LANE_HEIGHT = { min: 26, max: 62 };
const MARKER_EVERY = 100;
const BODY = 9;
/** Where a placed runner pulls up, past the line. */
const PULL_UP = 12;
const PHOTO_MS = 1500;
const FLASH_MS = 260;

const ZONE_FILL: Record<Zone["kind"], string> = { wind: "rgba(96,150,255,.22)", boost: "rgba(60,220,140,.22)" };
const ZONE_INK: Record<Zone["kind"], string> = { wind: "rgba(170,205,255,.8)", boost: "rgba(130,255,190,.9)" };

export function createRenderer(scene: { sprinters: Sprinter[]; elapsedMs(): number; photoFinish(): PhotoFinish | null }) {
  const { sprinters } = scene;
  /** The metre mark at the left edge of the view, and how many metres the view shows. */
  let cameraLeft: number | null = null;
  let cameraView: number | null = null;

  /** The whole track at a glance: everyone as a dot, whatever the view has scrolled to. */
  function drawTrackMap(ctx: CanvasRenderingContext2D, viewport: Viewport, y: number) {
    const width = viewport.width - MAP_INSET * 2;
    const at = (metres: number) => MAP_INSET + (width * clamp(metres, 0, TRACK_METRES)) / TRACK_METRES;
    ctx.fillStyle = "rgba(248,248,248,.18)";
    ctx.fillRect(MAP_INSET, y - 2, width, 4);
    ctx.fillStyle = "rgba(245,130,60,.75)";
    ctx.fillRect(at(SPURT_FROM), y - 2, at(TRACK_METRES) - at(SPURT_FROM), 4);
    for (const sprinter of [...sprinters].sort((a, b) => a.metres - b.metres)) {
      ctx.fillStyle = sprinter.racer.color;
      ctx.strokeStyle = "rgba(14,10,12,.9)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(at(sprinter.metres), y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.font = "800 10px Pretendard, system-ui, sans-serif";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "rgba(248,248,248,.6)";
    ctx.textAlign = "left";
    ctx.fillText("START", MAP_INSET, y - 9);
    ctx.textAlign = "right";
    ctx.fillText("1000m 🏁", MAP_INSET + width, y - 9);
  }

  function drawStands(ctx: CanvasRenderingContext2D, viewport: Viewport, left: number, trackTop: number) {
    const sky = ctx.createLinearGradient(0, 0, 0, trackTop);
    sky.addColorStop(0, "#150D18");
    sky.addColorStop(1, "#3A1A2A");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, viewport.width, trackTop);
    // A pixel crowd, sliding by slower than the track.
    const block = 8;
    const slide = (left * 1.1) % (block * 6);
    for (let column = -1; column * block < viewport.width + block * 6; column++) {
      for (let row = 0; row < 3; row++) {
        const shade = (column * 7 + row * 13 + Math.floor((left * 1.1) / (block * 6)) * 6 * 7) % 5;
        ctx.fillStyle = ["#5A2738", "#7A3046", "#3F1D2B", "#96405A", "#4B2232"][Math.abs(shade)]!;
        ctx.fillRect(column * block - slide, trackTop - 46 + row * block, block - 1, block - 1);
      }
    }
    ctx.fillStyle = "#24141B";
    ctx.fillRect(0, trackTop - 22, viewport.width, 22);
  }

  function drawTrack(ctx: CanvasRenderingContext2D, viewport: Viewport, x: (metres: number) => number, trackTop: number, laneHeight: number) {
    const trackHeight = laneHeight * sprinters.length;
    ctx.fillStyle = "#0E0A0C";
    ctx.fillRect(0, trackTop + trackHeight, viewport.width, viewport.height - trackTop - trackHeight);
    for (let lane = 0; lane < sprinters.length; lane++) {
      ctx.fillStyle = lane % 2 === 0 ? "#5B2A33" : "#532630";
      ctx.fillRect(0, trackTop + lane * laneHeight, viewport.width, laneHeight);
    }
    // The last 200 m glows warmer.
    ctx.fillStyle = "rgba(245,130,60,.14)";
    ctx.fillRect(x(SPURT_FROM), trackTop, x(TRACK_METRES) - x(SPURT_FROM), trackHeight);
    ctx.fillStyle = "rgba(248,248,248,.28)";
    for (let lane = 1; lane < sprinters.length; lane++) ctx.fillRect(0, trackTop + lane * laneHeight - 1, viewport.width, 1);

    ctx.font = "800 11px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (let metres = 0; metres < TRACK_METRES; metres += MARKER_EVERY) {
      ctx.fillStyle = "rgba(248,248,248,.3)";
      ctx.fillRect(x(metres) - 1, trackTop, 2, trackHeight);
      if (metres === 0) continue;
      ctx.fillStyle = "rgba(248,248,248,.8)";
      ctx.fillText(`${metres}m`, x(metres), trackTop - 6);
    }
    ctx.font = "900 12px Pretendard, system-ui, sans-serif";
    ctx.fillStyle = "#F5B83D";
    ctx.fillText("🔥 LAST 200m", x(SPURT_FROM), trackTop - 24);
    ctx.fillText("🏁 FINISH", x(TRACK_METRES), trackTop - 6);
    // The tape: a chequered strip across every lane.
    const square = 5;
    for (let y = trackTop, row = 0; y < trackTop + trackHeight; y += square, row++) {
      for (let column = 0; column < 2; column++) {
        ctx.fillStyle = (row + column) % 2 === 0 ? "#F8F8F8" : "#CE2C4F";
        ctx.fillRect(x(TRACK_METRES) + column * square, y, square, Math.min(square, trackTop + trackHeight - y));
      }
    }
  }

  /** A lane's zones, with streaks blowing against the runner or chevrons pointing it on, and its hurdles. */
  function drawLane(ctx: CanvasRenderingContext2D, sprinter: Sprinter, x: (metres: number) => number, top: number, laneHeight: number, now: number, viewport: Viewport) {
    const middle = top + laneHeight / 2;
    for (const zone of sprinter.course.zones) {
      const from = x(zone.from);
      const to = x(zone.to);
      if (to < 0 || from > viewport.width) continue;
      ctx.fillStyle = ZONE_FILL[zone.kind];
      ctx.fillRect(from, top + 2, to - from, laneHeight - 4);
      ctx.strokeStyle = ZONE_INK[zone.kind];
      ctx.lineWidth = 1.6;
      const width = to - from;
      for (let i = 0; i < 4; i++) {
        const drift = ((now / 1000) * (zone.kind === "wind" ? -70 : 90) + i * (width / 4)) % width;
        const at = from + ((drift + width) % width);
        ctx.beginPath();
        if (zone.kind === "wind") {
          ctx.moveTo(at, middle + ((i % 2) * 2 - 1) * laneHeight * 0.2);
          ctx.lineTo(Math.max(from, at - 12), middle + ((i % 2) * 2 - 1) * laneHeight * 0.2);
        } else {
          ctx.moveTo(at - 4, middle - 5);
          ctx.lineTo(at + 2, middle);
          ctx.lineTo(at - 4, middle + 5);
        }
        ctx.stroke();
      }
    }
    for (const hurdle of sprinter.course.hurdles) {
      const at = x(hurdle.at);
      if (at < -10 || at > viewport.width + 10) continue;
      const knockedOver = hurdle.trips && sprinter.metres > hurdle.at;
      ctx.fillStyle = "#F8F8F8";
      if (knockedOver) ctx.fillRect(at, top + laneHeight - 7, 12, 3);
      else ctx.fillRect(at - 1.5, top + laneHeight * 0.3, 3, laneHeight * 0.55);
      ctx.fillStyle = "#CE2C4F";
      if (!knockedOver) ctx.fillRect(at - 1.5, top + laneHeight * 0.3, 3, 4);
    }
    ctx.font = "800 9px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(248,248,248,.5)";
    ctx.fillText(sprinter.pacing.label, 4, top + 3);
  }

  function drawSprinter(ctx: CanvasRenderingContext2D, sprinter: Sprinter, at: number, middle: number, now: number) {
    const placed = sprinter.slot !== null;
    const stride = placed ? 0 : now / 55 + sprinter.lane * 1.3;
    const y = middle + 3 + (placed ? 0 : Math.abs(Math.sin(stride)) * -3);
    if (sprinter.spurting && !placed) {
      // The flame: longer for a harder kick, flickering.
      const length = 16 + sprinter.spurtKick * 110 + Math.sin(now / 35 + sprinter.lane) * 4;
      for (const [reach, half, colour] of [[1, BODY * 0.8, "rgba(255,120,40,.85)"], [0.6, BODY * 0.5, "rgba(255,220,120,.95)"]] as const) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.moveTo(at - BODY + 2, y - half);
        ctx.lineTo(at - BODY - length * reach, y);
        ctx.lineTo(at - BODY + 2, y + half);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.save();
    ctx.translate(at, y);
    if (sprinter.stumbling && !placed) ctx.rotate(0.45);
    // Pixel legs under a square body.
    ctx.fillStyle = "#F8F8F8";
    const swing = Math.sin(stride) * 4;
    ctx.fillRect(-5 + swing, BODY - 1, 3, 5);
    ctx.fillRect(2 - swing, BODY - 1, 3, 5);
    ctx.fillStyle = sprinter.racer.color;
    ctx.fillRect(-BODY, -BODY, BODY * 2, BODY * 2);
    ctx.strokeStyle = "rgba(255,255,255,.8)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-BODY, -BODY, BODY * 2, BODY * 2);
    ctx.restore();
    drawEmoji(ctx, sprinter.racer.emoji, at, y, 12);
    if (sprinter.stumbling && !placed) drawEmoji(ctx, "💫", at + BODY + 6, y - BODY, 10);
    if (placed) {
      ctx.font = "900 11px Pretendard, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = sprinter.slot === 1 ? "#F5B83D" : "#F8F8F8";
      ctx.fillText(`${sprinter.slot}번`, at + BODY + 5, y);
    }
  }

  function drawPhotoFinish(ctx: CanvasRenderingContext2D, viewport: Viewport, photo: PhotoFinish, since: number, finishX: number, trackTop: number, trackHeight: number) {
    const flash = 1 - since / FLASH_MS;
    if (flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(flash * 0.7).toFixed(3)})`;
      ctx.fillRect(0, 0, viewport.width, viewport.height);
    }
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.fillRect(finishX - 1, trackTop, 2, trackHeight);
    const width = Math.min(viewport.width - 24, 300);
    const left = (viewport.width - width) / 2;
    ctx.fillStyle = "rgba(14,10,12,.88)";
    ctx.fillRect(left, 8, width, 50);
    ctx.strokeStyle = "#F5B83D";
    ctx.lineWidth = 2;
    ctx.strokeRect(left, 8, width, 50);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 15px Pretendard, system-ui, sans-serif";
    ctx.fillStyle = "#F5B83D";
    ctx.fillText("📸 PHOTO FINISH", viewport.width / 2, 24);
    ctx.font = "700 12px Pretendard, system-ui, sans-serif";
    ctx.fillStyle = "#F8F8F8";
    ctx.fillText(`${photo.first} ▸ ${photo.second} · ${photo.marginMetres.toFixed(1)}m 차`, viewport.width / 2, 44);
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      const now = scene.elapsedMs();
      const laneHeight = clamp((viewport.height - STANDS - APRON) / sprinters.length, LANE_HEIGHT.min, LANE_HEIGHT.max);
      const trackHeight = laneHeight * sprinters.length;
      const trackTop = STANDS + Math.max(0, (viewport.height - STANDS - APRON - trackHeight) / 2);

      // Hold the leader with track ahead of it and the back-marker in sight, widening the view as the pack strings out.
      const racing = sprinters.filter((sprinter) => sprinter.slot === null).map((sprinter) => sprinter.metres);
      const lead = Math.max(...racing);
      const spread = racing.length > 0 ? lead - Math.min(...racing) : 0;
      cameraView = easeCamera(cameraView, clamp(spread / (LEADER_AT - BACK_MARKER_AT), VIEW_METRES.min, VIEW_METRES.max));
      const view = cameraView;
      const furthest = TRACK_METRES + PAST_FINISH - view;
      cameraLeft = easeCamera(cameraLeft, clamp(racing.length > 0 ? lead - view * LEADER_AT : furthest, -BEFORE_START, furthest));
      const left = cameraLeft;
      const perMetre = viewport.width / view;
      const x = (metres: number) => (metres - left) * perMetre;

      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      drawStands(ctx, viewport, left * perMetre, trackTop);
      drawTrackMap(ctx, viewport, trackTop - 74);
      drawTrack(ctx, viewport, x, trackTop, laneHeight);
      for (const sprinter of sprinters) drawLane(ctx, sprinter, x, trackTop + sprinter.lane * laneHeight, laneHeight, now, viewport);
      const spots = sprinters.map((sprinter) => ({
        sprinter,
        at: x(sprinter.slot === null ? sprinter.metres : TRACK_METRES + PULL_UP),
        middle: trackTop + (sprinter.lane + 0.5) * laneHeight,
      }));
      for (const { sprinter, at, middle } of spots) drawSprinter(ctx, sprinter, at, middle, now);
      // Names on top of every runner, so neighbours stay readable.
      for (const { sprinter, at, middle } of spots) drawNameTag(ctx, sprinter.racer.name, at, middle - BODY - 1);
      const photo = scene.photoFinish();
      if (photo && now - photo.atMs < PHOTO_MS) drawPhotoFinish(ctx, viewport, photo, now - photo.atMs, x(TRACK_METRES), trackTop, trackHeight);
      ctx.restore();
    },
  };
}
