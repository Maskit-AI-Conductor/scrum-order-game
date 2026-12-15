/** Drawing for 🔮 marble-pinball. Reads the simulation, never changes it. */

import type Matter from "matter-js";
import type { Viewport } from "../../engine/contract";
import { COURSE_WIDTH, MARBLE_RADIUS, type Course } from "./course";
import type { Marble } from "./engine";

const FILL: Readonly<Record<string, string>> = {
  wall: "#171013",
  ramp: "#3B2930",
  peg: "#F2C0CA",
  wheel: "#F5B83D",
  seesaw: "#E8899B",
};
const EDGE: Readonly<Record<string, string>> = {
  ramp: "#CE2C4F",
  wheel: "#FFD98A",
  seesaw: "#FFD0DA",
};

function trace(ctx: CanvasRenderingContext2D, body: Matter.Body) {
  const vertices = body.vertices;
  ctx.beginPath();
  ctx.moveTo(vertices[0]!.x, vertices[0]!.y);
  for (let i = 1; i < vertices.length; i++) ctx.lineTo(vertices[i]!.x, vertices[i]!.y);
  ctx.closePath();
}

export function createRenderer(scene: { course: Course; marbles: Marble[]; stage(): number; slowMotion(): boolean }) {
  const { course, marbles } = scene;
  let cameraY: number | null = null;

  function drawCourse(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    for (const body of course.bodies) {
      if (body.bounds.max.y < top || body.bounds.min.y > bottom) continue;
      const parts = body.parts.length > 1 ? body.parts.slice(1) : [body];
      ctx.fillStyle = FILL[body.label] ?? "#3B2930";
      const edge = EDGE[body.label];
      if (body.label === "peg") {
        ctx.shadowColor = "#E8899B";
        ctx.shadowBlur = 6;
      }
      for (const part of parts) {
        trace(ctx, part);
        ctx.fill();
        if (edge) {
          ctx.strokeStyle = edge;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;
      if (body.label === "wheel") {
        ctx.fillStyle = "#6E1529";
        ctx.beginPath();
        ctx.arc(body.position.x, body.position.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawStageNames(ctx: CanvasRenderingContext2D) {
    ctx.font = "800 13px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    course.stages.forEach((stage, i) => {
      ctx.fillStyle = i === scene.stage() ? "rgba(232,137,155,.85)" : "rgba(248,248,248,.22)";
      ctx.fillText(`${i + 1} · ${stage.name}`, COURSE_WIDTH - 28, stage.y + 26);
    });
  }

  function drawFinish(ctx: CanvasRenderingContext2D) {
    const size = 10;
    for (let x = 20, i = 0; x < COURSE_WIDTH - 20; x += size, i++) {
      for (let row = 0; row < 2; row++) {
        ctx.fillStyle = (i + row) % 2 === 0 ? "#F8F8F8" : "#1A1315";
        ctx.fillRect(x, course.finishY + row * size, size, size);
      }
    }
    ctx.font = "900 14px Pretendard, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#F5B83D";
    ctx.fillText("🏁 FINISH", COURSE_WIDTH / 2, course.finishY + 28);
  }

  function drawMarbles(ctx: CanvasRenderingContext2D) {
    const racing = marbles.filter((m) => m.slot === null);
    for (const marble of racing) {
      const { x, y } = marble.body.position;
      const glass = ctx.createRadialGradient(x - 3, y - 3, 1, x, y, MARBLE_RADIUS);
      glass.addColorStop(0, "#FFFFFF");
      glass.addColorStop(0.35, marble.racer.color);
      glass.addColorStop(1, "rgba(0,0,0,.55)");
      ctx.fillStyle = marble.racer.color;
      ctx.beginPath();
      ctx.arc(x, y, MARBLE_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = glass;
      ctx.globalAlpha = 0.75;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(255,255,255,.7)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // Labels on top of every marble, so a pack stays readable.
    ctx.textAlign = "center";
    for (const marble of racing) {
      const { x, y } = marble.body.position;
      ctx.font = "11px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
      ctx.textBaseline = "middle";
      ctx.fillText(marble.racer.emoji, x, y + 0.5);
      ctx.font = "700 9.5px Pretendard, system-ui, sans-serif";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "rgba(14,10,12,.85)";
      ctx.strokeText(marble.racer.name, x, y - MARBLE_RADIUS - 2);
      ctx.fillStyle = "#F8F8F8";
      ctx.fillText(marble.racer.name, x, y - MARBLE_RADIUS - 2);
    }
  }

  return {
    draw(ctx: CanvasRenderingContext2D, viewport: Viewport) {
      const scale = viewport.width / COURSE_WIDTH;
      const visible = viewport.height / scale;

      // Follow the leader, with the pack still in view behind it.
      const depths = marbles.filter((m) => m.slot === null).map((m) => m.body.position.y).sort((a, b) => b - a);
      const focus = depths.length > 0 ? depths[0]! * 0.6 + depths[Math.floor(depths.length / 2)]! * 0.4 : course.finishY;
      const lowest = course.bottomY - visible;
      const target = Math.max(Math.min(course.startY - 110, lowest), Math.min(lowest, focus - visible * 0.5));
      cameraY = cameraY === null ? target : cameraY + (target - cameraY) * 0.09;

      ctx.save();
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      const sky = ctx.createLinearGradient(0, 0, 0, viewport.height);
      sky.addColorStop(0, "#1D0E13");
      sky.addColorStop(1, "#0E0A0C");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, viewport.width, viewport.height);
      ctx.scale(scale, scale);
      ctx.translate(0, -cameraY);

      drawStageNames(ctx);
      drawFinish(ctx);
      drawCourse(ctx, cameraY - 40, cameraY + visible + 40);
      drawMarbles(ctx);
      ctx.restore();

      if (scene.slowMotion()) {
        ctx.save();
        const vignette = ctx.createRadialGradient(viewport.width / 2, viewport.height / 2, viewport.height * 0.25, viewport.width / 2, viewport.height / 2, viewport.height * 0.75);
        vignette.addColorStop(0, "rgba(0,0,0,0)");
        vignette.addColorStop(1, "rgba(206,44,79,.35)");
        ctx.fillStyle = vignette;
        ctx.fillRect(0, 0, viewport.width, viewport.height);
        ctx.font = "900 18px Pretendard, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = "#F5B83D";
        ctx.fillText("📸 PHOTO FINISH", viewport.width / 2, 34);
        ctx.restore();
      }
    },
  };
}
