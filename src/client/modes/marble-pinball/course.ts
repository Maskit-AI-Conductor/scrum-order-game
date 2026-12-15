/**
 * The 🔮 marble-pinball course: five stages of static geometry plus three moving obstacles.
 *
 *   1. zig-zag entry ramps   2. gathering funnel   3. Galton peg forest
 *   4. twin bucket wheels and a seesaw switch gate   5. final chicane to the photo finish
 *
 * Pacing comes from this geometry, never from gravity or restitution (ADR-0002). Every gap a
 * marble can enter next to a moving obstacle is wider than a marble, so nothing can be pinched.
 */

import Matter from "matter-js";

const { Bodies, Body } = Matter;

/** The realistic-gravity constants (ADR-0002). Fix the course, not these. */
export const PHYSICS = {
  gravityY: 0.95,
  marbleRestitution: 0.18,
  wallRestitution: 0.08,
  pegRestitution: 0.25,
  substepsPerFrame: 2,
  substepMs: 1000 / 120,
} as const;

export const COURSE_WIDTH = 520;
export const MARBLE_RADIUS = 8;

const WALL = 20;
const LEFT = WALL;
const RIGHT = COURSE_WIDTH - WALL;
const CENTER = COURSE_WIDTH / 2;

/** A static body that is turned by hand each substep, carrying a matching angular velocity. */
export interface Spinner {
  body: Matter.Body;
  kind: "wheel" | "seesaw";
  /** The angle at simulated time `ms`. */
  angleAt(ms: number): number;
}

export interface Stage {
  name: string;
  /** Commentary when the leader enters. `{0}` is the leader. */
  line: string;
  /** The stage begins at this depth. */
  y: number;
}

export interface Course {
  bodies: Matter.Body[];
  spinners: Spinner[];
  stages: Stage[];
  startY: number;
  finishY: number;
  /** Where the bottom of the course is drawn. */
  bottomY: number;
  /** Start positions for `count` marbles: a compact cluster, front rows first. */
  startSlots(count: number): { x: number; y: number }[];
}

const surface = { isStatic: true } as const;

/**
 * Matter resets a static body to friction 1 and restitution 0 when it is created, whatever the
 * options say, so a course piece gets its material here, afterwards. Surfaces are frictionless:
 * a marble is simulated as a many-sided polygon, and a polygon made to roll grinds to a crawl.
 */
function material<T extends Matter.Body>(body: T, restitution: number = PHYSICS.wallRestitution): T {
  body.friction = 0;
  body.frictionStatic = 0;
  body.restitution = restitution;
  return body;
}

/** A straight static bar from (x0, y0) to (x1, y1), `thick` deep. */
function bar(x0: number, y0: number, x1: number, y1: number, thick: number, label: string): Matter.Body {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return material(
    Bodies.rectangle((x0 + x1) / 2, (y0 + y1) / 2, length, thick, {
      ...surface,
      angle: Math.atan2(y1 - y0, x1 - x0),
      label,
      chamfer: { radius: Math.min(4, thick / 2 - 0.5) },
    }),
  );
}

/** A sharp ridge with its point at (x, y), so no marble can balance where two slopes meet. */
function ridge(x: number, y: number): Matter.Body {
  const body = Bodies.fromVertices(x, y, [[{ x: 0, y: -15 }, { x: 13, y: 7 }, { x: -13, y: 7 }]], { ...surface, label: "ramp" });
  // fromVertices centres the shape on its centroid; put the point itself at (x, y).
  Body.setPosition(body, { x, y: y + (body.position.y - body.bounds.min.y) });
  return material(body);
}

/** A ramp running the width of the course, leaving `gap` open at its low end. */
function ramp(y: number, lowSide: "left" | "right", drop: number, gap: number, label = "ramp"): Matter.Body {
  return lowSide === "right"
    ? bar(LEFT - 4, y, RIGHT - gap, y + drop, 12, label)
    : bar(RIGHT + 4, y, LEFT + gap, y + drop, 12, label);
}

function bucketWheel(x: number, y: number, radius: number, paddles: number): Matter.Body {
  const parts: Matter.Body[] = [Bodies.circle(x, y, 13)];
  for (let i = 0; i < paddles; i++) {
    const angle = (i / paddles) * Math.PI * 2;
    const mid = radius / 2 + 4;
    parts.push(
      Bodies.rectangle(x + Math.cos(angle) * mid, y + Math.sin(angle) * mid, radius - 8, 8, { angle, chamfer: { radius: 3 } }),
    );
  }
  const wheel = Body.create({ parts, isStatic: true, label: "wheel" });
  Body.setPosition(wheel, { x, y });
  return material(wheel);
}

// Stage 1: zig-zag entry ramps.
const RAMP_COUNT = 5;
const RAMP_TOP = 76;
const RAMP_DROP = 58;
const RAMP_PITCH = 120;
const RAMP_GAP = 62;
// Stage 2: gathering funnel.
const FUNNEL_TOP = RAMP_TOP + RAMP_COUNT * RAMP_PITCH + 6;
const FUNNEL_DROP = 96;
const THROAT = 84;
// Stage 3: Galton peg forest.
const PEG_ROWS = 11;
const PEG_PITCH_X = 48;
const PEG_PITCH_Y = 44;
const PEG_RADIUS = 4.5;
const PEGS_TOP = FUNNEL_TOP + FUNNEL_DROP + 56;
// Stage 4: twin bucket wheels over a seesaw switch gate.
const WHEEL_RADIUS = 76;
const ROOF_CLEARANCE = 30;
const ROOF_RISE = 52;
const WHEEL_Y = PEGS_TOP + PEG_ROWS * PEG_PITCH_Y + ROOF_RISE + ROOF_CLEARANCE + WHEEL_RADIUS;
const WHEEL_X = (CENTER - 10 - LEFT) / 2 + LEFT;
const WHEEL_SPEED = 1.5; // rad/s
const HOPPER_TOP = WHEEL_Y + WHEEL_RADIUS + 2;
const HOPPER_DROP = 72;
const SEESAW_Y = HOPPER_TOP + HOPPER_DROP + 54;
const SEESAW_LENGTH = 164;
const SEESAW_TILT = 0.4; // rad
const SEESAW_PERIOD_MS = 3200;
const SEESAW_SNAP = 3;
// Stage 5: final chicane and the finish.
const CHICANE_TOP = SEESAW_Y + 84;
const CHICANE_LEVELS = 2;
const CHICANE_ROOF_DROP = 36;
const CHICANE_FALL = 46;
const CHICANE_VEE_DROP = 38;
const CHICANE_GATE = 72;
const CHICANE_PITCH = CHICANE_ROOF_DROP + CHICANE_FALL + CHICANE_VEE_DROP + 50;
const FINISH_Y = CHICANE_TOP + CHICANE_LEVELS * CHICANE_PITCH - 6;

/** `phase` (0..1) sets where the seesaw starts its swing, so seeds differ. */
export function buildCourse(phase: number): Course {
  const bodies: Matter.Body[] = [];
  const bottomY = FINISH_Y + 120;

  // Side walls, thick enough that nothing tunnels out, running well above the start.
  for (const x of [LEFT - 40, RIGHT + 40]) {
    bodies.push(material(Bodies.rectangle(x, bottomY / 2 - 150, 80, bottomY + 700, { ...surface, label: "wall" })));
  }

  for (let i = 0; i < RAMP_COUNT; i++) {
    bodies.push(ramp(RAMP_TOP + i * RAMP_PITCH, i % 2 === 0 ? "right" : "left", RAMP_DROP, RAMP_GAP));
  }

  const throatLeft = CENTER - THROAT / 2;
  const throatRight = CENTER + THROAT / 2;
  bodies.push(bar(LEFT - 4, FUNNEL_TOP, throatLeft, FUNNEL_TOP + FUNNEL_DROP, 12, "ramp"));
  bodies.push(bar(RIGHT + 4, FUNNEL_TOP, throatRight, FUNNEL_TOP + FUNNEL_DROP, 12, "ramp"));

  for (let row = 0; row < PEG_ROWS; row++) {
    const y = PEGS_TOP + row * PEG_PITCH_Y;
    // Even rows end in half-pegs set into the walls; odd rows sit between them.
    const first = row % 2 === 0 ? LEFT : LEFT + PEG_PITCH_X / 2;
    for (let x = first; x <= RIGHT + 0.5; x += PEG_PITCH_X) {
      // Sixteen sides with a corner on top: a marble landing dead centre rolls off instead of perching.
      bodies.push(material(Bodies.polygon(x, y, 16, PEG_RADIUS, { ...surface, angle: Math.PI / 16, label: "peg" }), PHYSICS.pegRestitution));
    }
  }

  // A roof splits the field and lands it on the outer, downward-turning half of each wheel, so a
  // marble rides a bucket down and around instead of being lifted for another lap.
  const roofEdgeY = WHEEL_Y - WHEEL_RADIUS - ROOF_CLEARANCE;
  const roofTopY = roofEdgeY - ROOF_RISE;
  bodies.push(bar(CENTER, roofTopY, WHEEL_X + 6, roofEdgeY, 10, "ramp"));
  bodies.push(bar(CENTER, roofTopY, COURSE_WIDTH - WHEEL_X - 6, roofEdgeY, 10, "ramp"));
  bodies.push(ridge(CENTER, roofTopY - 12));
  bodies.push(material(Bodies.rectangle(CENTER, (roofTopY + WHEEL_Y + 30) / 2, 20, WHEEL_Y + 30 - roofTopY, { ...surface, label: "ramp" })));
  bodies.push(bar(LEFT - 4, HOPPER_TOP, throatLeft, HOPPER_TOP + HOPPER_DROP, 12, "ramp"));
  bodies.push(bar(RIGHT + 4, HOPPER_TOP, throatRight, HOPPER_TOP + HOPPER_DROP, 12, "ramp"));

  const leftWheel = bucketWheel(WHEEL_X, WHEEL_Y, WHEEL_RADIUS, 5);
  const rightWheel = bucketWheel(COURSE_WIDTH - WHEEL_X, WHEEL_Y, WHEEL_RADIUS, 5);
  const seesaw = material(Bodies.rectangle(CENTER, SEESAW_Y, SEESAW_LENGTH, 9, { ...surface, label: "seesaw", chamfer: { radius: 4 } }));
  // The wheels turn outward over the top, so their undersides sweep marbles in toward the seesaw.
  const spinners: Spinner[] = [
    { body: leftWheel, kind: "wheel", angleAt: (ms) => (-WHEEL_SPEED * ms) / 1000 },
    { body: rightWheel, kind: "wheel", angleAt: (ms) => (WHEEL_SPEED * ms) / 1000 + Math.PI / 5 },
    // A switch, not a swing: it dwells tilted long enough for a marble to roll off, then flips.
    {
      body: seesaw,
      kind: "seesaw",
      angleAt: (ms) =>
        (SEESAW_TILT * Math.tanh(SEESAW_SNAP * Math.sin((ms / SEESAW_PERIOD_MS + phase) * Math.PI * 2))) / Math.tanh(SEESAW_SNAP),
    },
  ];
  for (const spinner of spinners) Body.setAngle(spinner.body, spinner.angleAt(0));
  bodies.push(leftWheel, rightWheel, seesaw);

  // The chicane alternates a roof (out to the walls) with a vee (back to the centre). Both lanes
  // are the same length, so the seesaw decides a marble's side, never its time.
  for (let i = 0; i < CHICANE_LEVELS; i++) {
    const roofY = CHICANE_TOP + i * CHICANE_PITCH;
    bodies.push(bar(CENTER, roofY, LEFT + RAMP_GAP, roofY + CHICANE_ROOF_DROP, 10, "ramp"));
    bodies.push(bar(CENTER, roofY, RIGHT - RAMP_GAP, roofY + CHICANE_ROOF_DROP, 10, "ramp"));
    bodies.push(ridge(CENTER, roofY - 12));
    const veeY = roofY + CHICANE_ROOF_DROP + CHICANE_FALL;
    bodies.push(bar(LEFT - 4, veeY, CENTER - CHICANE_GATE / 2, veeY + CHICANE_VEE_DROP, 10, "ramp"));
    bodies.push(bar(RIGHT + 4, veeY, CENTER + CHICANE_GATE / 2, veeY + CHICANE_VEE_DROP, 10, "ramp"));
  }

  const startY = RAMP_TOP - 34;
  return {
    bodies,
    spinners,
    stages: [
      { name: "지그재그 램프", line: "", y: startY },
      { name: "깔때기", line: "{0:이/가} 가장 먼저 깔때기로 빨려 들어갑니다!", y: FUNNEL_TOP - 20 },
      { name: "갈톤 핀 숲", line: "선두 {0}, 갈톤 핀 숲에 진입! 여기서부턴 운입니다!", y: PEGS_TOP - 20 },
      { name: "버킷 휠 · 시소 게이트", line: "{0:이/가} 쌍둥이 버킷 휠에 올라탑니다!", y: WHEEL_Y - WHEEL_RADIUS - ROOF_CLEARANCE - ROOF_RISE },
      { name: "최종 시케인", line: "{0}, 시소 게이트를 지나 최종 시케인으로!", y: CHICANE_TOP - 30 },
    ],
    startY,
    finishY: FINISH_Y,
    bottomY,
    startSlots(count) {
      const perRow = 6;
      const pitch = MARBLE_RADIUS * 2 + 5;
      return Array.from({ length: count }, (_, i) => ({
        x: LEFT + 22 + (i % perRow) * pitch + (Math.floor(i / perRow) % 2) * (pitch / 2),
        y: startY - Math.floor(i / perRow) * pitch,
      }));
    },
  };
}
