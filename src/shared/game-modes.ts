/** The seven Game Modes a Scrum Race can be played as. Shared by the Worker and the arcade. */
export const GAME_MODE_IDS = [
  "marble-pinball",
  "duck-derby",
  "ghost-ladder",
  "track-sprint",
  "plinko-drop",
  "balloon-ascent",
  "ice-bumper",
] as const;

export type GameModeId = (typeof GAME_MODE_IDS)[number];

/** Whether the first speaking slot goes to whoever finishes first or to whoever is eliminated first. */
export const RULE_POLARITIES = ["first-in", "first-out"] as const;

export type RulePolarity = (typeof RULE_POLARITIES)[number];
