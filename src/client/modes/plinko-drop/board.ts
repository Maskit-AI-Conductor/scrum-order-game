/**
 * The 🎯 plinko-drop board: a 14-row staggered Galton pegboard, split by a collector funnel.
 *
 *   drop hatches → 7 peg rows → rotating side bells → collector funnel → windmill
 *   → 7 peg rows → finish gates
 *
 * A ball crosses it in a few seconds; the half-minute comes from dropping people a few at a
 * time (see engine.ts), never from gravity or restitution (ADR-0002). Every gap a ball can enter
 * next to a turning part is wider than a ball, so nothing can be pinched.
 */

import Matter from "matter-js";
import { REAL_GRAVITY, bar, material, peg, surface, type Spinner } from "../../engine/marble-kit";

const { Bodies, Body } = Matter;

/**
 * The realistic-gravity constants (ADR-0002). Fix the board, not these. Matter bounces a pair at
 * the higher of its two restitutions, so 0.22 on the ball is what every surface gives back.
 */
export const PHYSICS = {
  ...REAL_GRAVITY,
  ballRestitution: 0.22,
  pegRestitution: 0.22,
} as const;

export const BOARD_WIDTH = 520;
export const BALL_RADIUS = 8;
export const PEG_ROWS = 14;
export const PEG_RADIUS = 4.5;

const WALL = 20;
const LEFT = WALL;
const RIGHT = BOARD_WIDTH - WALL;
const CENTER = BOARD_WIDTH / 2;

const DROP_Y = 64;
const PEG_PITCH_X = 48;
const PEG_PITCH_Y = 38;
const ROWS_PER_HALF = PEG_ROWS / 2;
const UPPER_TOP = 112;
const UPPER_BOTTOM = UPPER_TOP + (ROWS_PER_HALF - 1) * PEG_PITCH_Y;
// Side bells: three-lobed brass cams that turn inward and knock balls toward the funnel.
const BELL_RADIUS = 24;
const BELL_INSET = 54;
const BELL_Y = UPPER_BOTTOM + 58;
const BELL_SPEED = 2.2; // rad/s
// Collector funnel and the windmill under its throat.
const FUNNEL_TOP = BELL_Y + BELL_RADIUS + 22;
const FUNNEL_DROP = 84;
const THROAT = 60;
const WINDMILL_LENGTH = 68;
const WINDMILL_Y = FUNNEL_TOP + FUNNEL_DROP + 62;
const WINDMILL_SPEED = 1.5; // rad/s
const LOWER_TOP = WINDMILL_Y + WINDMILL_LENGTH / 2 + 30;
const LOWER_BOTTOM = LOWER_TOP + (ROWS_PER_HALF - 1) * PEG_PITCH_Y;
// Finish gates.
const GATE_COUNT = 6;
const GATE_TOP = LOWER_BOTTOM + 34;
const GATE_DEPTH = 60;
const FINISH_Y = GATE_TOP + GATE_DEPTH / 2;

export type PlinkoSpinner = Spinner<"bell" | "windmill">;

export interface Board {
  bodies: Matter.Body[];
  spinners: PlinkoSpinner[];
  /** The 14 rows, top to bottom, with where their pegs are. */
  pegRows: { y: number; xs: number[] }[];
  /** Which row a peg body belongs to, by body id. */
  rowOfPeg: ReadonlyMap<number, number>;
  /** Where a ball can be dropped: one hatch above each free-standing peg of the top row, so the first row chimes too. */
  hatches: number[];
  dropY: number;
  /** The funnel's throat. */
  funnelY: number;
  gates: number;
  finishY: number;
  bottomY: number;
}

/** `phase` (0..1) sets where the bells and windmill start; `windmillDirection` which way the windmill goes round. */
export function buildBoard(phase: number, windmillDirection: 1 | -1): Board {
  const bodies: Matter.Body[] = [];
  const bottomY = GATE_TOP + GATE_DEPTH + 30;

  // Side walls, thick enough that nothing tunnels out.
  for (const x of [LEFT - 40, RIGHT + 40]) {
    bodies.push(material(Bodies.rectangle(x, bottomY / 2, 80, bottomY + 400, { ...surface, label: "wall" }), PHYSICS.ballRestitution));
  }

  const pegRows: Board["pegRows"] = [];
  const rowOfPeg = new Map<number, number>();
  for (let row = 0; row < PEG_ROWS; row++) {
    const half = Math.floor(row / ROWS_PER_HALF);
    const y = (half === 0 ? UPPER_TOP : LOWER_TOP) + (row % ROWS_PER_HALF) * PEG_PITCH_Y;
    // Even rows end in half-pegs set into the walls; odd rows sit between them.
    const first = row % 2 === 0 ? LEFT : LEFT + PEG_PITCH_X / 2;
    const xs: number[] = [];
    for (let x = first; x <= RIGHT + 0.5; x += PEG_PITCH_X) {
      const body = peg(x, y, PEG_RADIUS, PHYSICS.pegRestitution);
      bodies.push(body);
      rowOfPeg.set(body.id, row);
      xs.push(x);
    }
    pegRows.push({ y, xs });
  }

  const throatLeft = CENTER - THROAT / 2;
  const throatRight = CENTER + THROAT / 2;
  bodies.push(bar(LEFT - 4, FUNNEL_TOP, throatLeft, FUNNEL_TOP + FUNNEL_DROP, 12, "funnel", PHYSICS.ballRestitution));
  bodies.push(bar(RIGHT + 4, FUNNEL_TOP, throatRight, FUNNEL_TOP + FUNNEL_DROP, 12, "funnel", PHYSICS.ballRestitution));

  const bell = (x: number) =>
    material(Bodies.polygon(x, BELL_Y, 3, BELL_RADIUS, { ...surface, label: "bell", chamfer: { radius: 7 } }), PHYSICS.ballRestitution);
  const windmill = material(
    Bodies.rectangle(CENTER, WINDMILL_Y, WINDMILL_LENGTH, 8, { ...surface, label: "windmill", chamfer: { radius: 3.5 } }),
    PHYSICS.ballRestitution,
  );
  const startAngle = phase * Math.PI * 2;
  // The bells turn inward over the top, so they throw balls toward the funnel, never at the wall.
  const spinners: PlinkoSpinner[] = [
    { body: bell(LEFT + BELL_INSET), kind: "bell", angleAt: (ms) => startAngle + (BELL_SPEED * ms) / 1000 },
    { body: bell(RIGHT - BELL_INSET), kind: "bell", angleAt: (ms) => -startAngle - (BELL_SPEED * ms) / 1000 },
    { body: windmill, kind: "windmill", angleAt: (ms) => startAngle + (windmillDirection * WINDMILL_SPEED * ms) / 1000 },
  ];
  for (const spinner of spinners) Body.setAngle(spinner.body, spinner.angleAt(0));
  bodies.push(...spinners.map((spinner) => spinner.body));

  const gateWidth = (RIGHT - LEFT) / GATE_COUNT;
  for (let i = 1; i < GATE_COUNT; i++) {
    bodies.push(
      material(
        Bodies.rectangle(LEFT + i * gateWidth, GATE_TOP + GATE_DEPTH / 2, 6, GATE_DEPTH, { ...surface, label: "gate", chamfer: { radius: 2.5 } }),
        PHYSICS.ballRestitution,
      ),
    );
  }

  const hatches: number[] = [];
  for (let x = LEFT + PEG_PITCH_X; x < RIGHT; x += PEG_PITCH_X) hatches.push(x);

  return {
    bodies,
    spinners,
    pegRows,
    rowOfPeg,
    hatches,
    dropY: DROP_Y,
    funnelY: FUNNEL_TOP + FUNNEL_DROP,
    gates: GATE_COUNT,
    finishY: FINISH_Y,
    bottomY,
  };
}
