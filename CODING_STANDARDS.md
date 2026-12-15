# Coding standards

Judgement calls a reviewer applies to a Game Mode change. Vocabulary follows `GLOSSARY.md`; the reasons behind the physics rules are in `docs/adr/0002-modular-7-game-arcade-and-realistic-gravity-physics.md`.

## Game Mode physics and pacing

- **Pacing comes from design.** Gravity 0.95, 2 substeps and restitution at or below 0.22 are fixed (ADR-0002). A Game Mode whose natural run is shorter than the 24 to 32 s window fills it with a schedule (`plinko-drop` drops people a few at a time) and says so in its file header.
- **Pacing decides when, the simulation decides who.** A pacing control applies one rule to every person at once (`PaceKeeper`'s scale, `ice-bumper`'s recklessness), so it can move an ending without choosing a name.
- **A schedule leaves no dead air.** Check the smallest head counts by eye: 2 to 5 people is where a schedule that works for 7 leaves the stage empty or makes the order a plain draw.
- **Turning parts go through `turnSpinners`** (`src/client/engine/marble-kit.ts`), which sets angle and matching angular velocity together. Every gap beside a turning part is wider than a ball.
- **Course pieces get their material from `material()`.** Matter resets a static body's friction and restitution on creation, and bounces a pair at the higher of the two restitutions, so a lower value on a surface than on the ball does nothing: leave it out.
- **Randomness comes from the seeded `Rng` only**, and `render` only reads. The contract suite replays and redraws to hold both.
- **A first-out Game Mode words its own commentary.** It passes a `template` on every cue, since the shell's shared "takes the lead" lines mean the opposite there.
- **Shared Matter pieces live in `engine/marble-kit.ts`, shared drawing in `engine/draw.ts`.** A second copy of either in a mode folder is the cue to move it.

## Tests

- **A test's name claims only what its assertions check.** "Every", "never" and "from the outside in" each need an assertion that would fail otherwise.
- **Sweep before trusting the contract suite.** Its pacing check is 20 runs. Before a new or retuned Game Mode is called done, run 150 seeds at each of 2, 3, 4, 5, 7, 9 and 11 people and report how many end outside the window.
- **Mode invariants read `inspect()`**, a read-only snapshot holding only fields some test uses.
- **A watchdog rules on the standings as they stood** before the frame it fires in, so its test can compare the Speaking Order with the standings one step earlier.
- **Browser tests read the screen.** Pacing and physics come from the HUD and the race clock; anything shown for under a second (the countdown) is recorded by an observer installed before the click, then asserted afterwards.
- **Browser tests pin `?seed=2026`**, checked headlessly to land every Game Mode inside the window for the seven Team Members. Re-check it when a Game Mode's pacing changes.
