/**
 * Shared pieces for the two Matter.js Game Modes, 🔮 marble-pinball and 🎯 plinko-drop (ADR-0002):
 * the realistic-gravity world, course materials, marbles that roll, obstacles that are turned
 * with a matching velocity, and the stall nudge that keeps a marble from sitting still.
 * Drawing them lives in ./draw.
 */

import Matter from "matter-js";
import { STEP_MS } from "./contract";

const { Engine, Bodies, Body } = Matter;

/** The realistic-gravity constants both marble modes share (ADR-0002). Fix the course, not these. */
export const REAL_GRAVITY = {
  gravityY: 0.95,
  substepsPerFrame: 2,
  substepMs: 1000 / 120,
} as const;

/** A marble slower than this (px per frame) is treated as not moving. */
const STALL_SPEED = 0.15;
/** How long a marble may sit still before a gentle sideways nudge. */
const STALL_MS = 2500;
const NUDGE_SPEED = 1.1;
const MARBLE_SIDES = 40;
const PEG_SIDES = 16;

export function createRealGravityWorld(): Matter.Engine {
  const physics = Engine.create({ gravity: { x: 0, y: REAL_GRAVITY.gravityY, scale: 0.001 } });
  physics.positionIterations = 8;
  physics.velocityIterations = 6;
  return physics;
}

export const surface = { isStatic: true } as const;

/**
 * Matter resets a static body to friction 1 and restitution 0 when it is created, whatever the
 * options say, so a course piece gets its material here, afterwards. Surfaces are frictionless:
 * a marble is simulated as a many-sided polygon, and a polygon made to roll grinds to a crawl.
 */
export function material<T extends Matter.Body>(body: T, restitution: number): T {
  body.friction = 0;
  body.frictionStatic = 0;
  body.restitution = restitution;
  return body;
}

/** A straight static bar from (x0, y0) to (x1, y1), `thick` deep. */
export function bar(x0: number, y0: number, x1: number, y1: number, thick: number, label: string, restitution: number): Matter.Body {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return material(
    Bodies.rectangle((x0 + x1) / 2, (y0 + y1) / 2, length, thick, {
      ...surface,
      angle: Math.atan2(y1 - y0, x1 - x0),
      label,
      chamfer: { radius: Math.min(4, thick / 2 - 0.5) },
    }),
    restitution,
  );
}

/** A peg with a corner on top: a marble landing dead centre rolls off instead of perching. */
export function peg(x: number, y: number, radius: number, restitution: number): Matter.Body {
  return material(Bodies.polygon(x, y, PEG_SIDES, radius, { ...surface, angle: Math.PI / PEG_SIDES, label: "peg" }), restitution);
}

/**
 * Matter gives a circle this small only 10 sides, and a decagon will not roll down a shallow
 * ramp. A marble is a many-sided polygon so it behaves as the sphere it is drawn as.
 */
export function marbleBody(x: number, y: number, radius: number, restitution: number): Matter.Body {
  return Bodies.polygon(x, y, MARBLE_SIDES, radius, {
    restitution,
    friction: 0,
    frictionStatic: 0,
    frictionAir: 0.006,
    density: 0.002,
    label: "marble",
  });
}

/** A static body that is turned by hand each substep, carrying a matching angular velocity. */
export interface Spinner<Kind extends string = string> {
  body: Matter.Body;
  kind: Kind;
  /** The angle at simulated time `ms`. */
  angleAt(ms: number): number;
}

/**
 * Turns each moving obstacle to where it belongs at `ms`, with the angular velocity of that turn,
 * so it hits marbles as hard as it moves (ADR-0002). Returns how far each one turned.
 */
export function turnSpinners(spinners: readonly Spinner[], ms: number): number[] {
  return spinners.map((spinner) => {
    const turn = spinner.angleAt(ms) - spinner.body.angle;
    Body.setAngle(spinner.body, spinner.body.angle + turn);
    Body.setAngularVelocity(spinner.body, turn);
    return turn;
  });
}

/** What a physics invariant needs to know about a spinner. */
export interface SpinnerSnapshot {
  kind: string;
  angle: number;
  /** How far it actually turned in the last substep. */
  turnPerSubstep: number;
  /** What the collision solver reads: the angle moved since the previous substep. */
  angularVelocity: number;
}

export function spinnerSnapshots(spinners: readonly Spinner[], lastTurns: readonly number[]): SpinnerSnapshot[] {
  return spinners.map((spinner, i) => ({
    kind: spinner.kind,
    angle: spinner.body.angle,
    turnPerSubstep: lastTurns[i]!,
    angularVelocity: spinner.body.angle - (spinner.body as Matter.Body & { anglePrev: number }).anglePrev,
  }));
}

export interface Stallable {
  body: Matter.Body;
  stalledMs: number;
  nudges: number;
}

/**
 * Call once a frame for a marble in play. One that has sat still too long gets a nudge: gentle
 * and sideways only, enough to roll off whatever it balanced on, alternating sides.
 */
export function nudgeIfStalled(marble: Stallable, courseWidth: number) {
  marble.stalledMs = marble.body.speed < STALL_SPEED ? marble.stalledMs + STEP_MS : 0;
  if (marble.stalledMs <= STALL_MS) return;
  const direction = (marble.nudges++ + (marble.body.position.x < courseWidth / 2 ? 0 : 1)) % 2 === 0 ? 1 : -1;
  Body.setVelocity(marble.body, { x: direction * NUDGE_SPEED, y: marble.body.velocity.y });
  marble.stalledMs = 0;
}
