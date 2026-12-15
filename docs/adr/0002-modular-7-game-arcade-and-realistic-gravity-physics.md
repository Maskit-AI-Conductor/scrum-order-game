---
status: accepted
---

# A modular seven-game arcade with realistic gravity, replacing the single marble page

Scrum Race was one monolithic `index.html`: a single marble course tuned as a "superball" (gravity 0.2, restitution 0.7) so it would look lively, preceded by a 4-second event roulette. It felt floaty, ran long, and was the same contest every morning. We are replacing it with seven lightweight Game Modes of roughly 25 to 30 seconds each, written as TypeScript modules behind one shared `GameEngine` contract, with a Game Mode picked at random on every visit and no roulette before the start.

Every Game Mode takes the same input (the people racing) and must hand back the same output (a complete Speaking Order). That contract is what lets the lobby, commentary, sound, result screen and Run History be written once, and lets a new Game Mode be added without touching the others.

For the marble modes we stop faking liveliness with low gravity and bouncy balls. They run Matter.js at gravity 0.95, with 2 physics substeps per frame, and moving obstacles carry a velocity that matches their motion. Restitution stays low: 0.18 for `marble-pinball`'s glass marbles and 0.22 for `plinko-drop`'s balls (spec #2, issue #7), which is as lively as a ball gets. Excitement comes from course design, not from unphysical constants.

## Considered Options

- **Keep tuning the single marble course**: rejected. The low-gravity, high-bounce constants are what made it read as fake, and one course cannot stay fresh daily.
- **One physics engine for all seven modes**: rejected. Only the marble modes are rigid-body problems; the others are simpler and more controllable as small purpose-built simulations.

## Consequences

- Realistic gravity makes fast balls tunnel through thin or moving obstacles; the substeps and velocity-synced obstacles exist to prevent that and must not be "simplified" away.
- Moving an obstacle by setting its position alone, without a matching velocity, makes it hit balls as if it were standing still. Obstacles must be moved with both.
- Pacing is no longer a by-product of slow physics. Each Game Mode has to be designed to finish inside its time window.
