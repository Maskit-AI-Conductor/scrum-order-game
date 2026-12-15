/**
 * The arcade's Game Modes. A Game Mode becomes playable by registering here; until it does,
 * its chip shows as coming soon and the random pick skips it.
 */

import { createRegistry } from "../engine/registry";
import { balloonAscent } from "./balloon-ascent/engine";
import { duckDerby } from "./duck-derby/engine";
import { ghostLadder } from "./ghost-ladder/engine";
import { iceBumper } from "./ice-bumper/engine";
import { marblePinball } from "./marble-pinball/engine";
import { plinkoDrop } from "./plinko-drop/engine";
import { trackSprint } from "./track-sprint/engine";

export const arcade = createRegistry();

arcade.register(marblePinball);
arcade.register(duckDerby);
arcade.register(ghostLadder);
arcade.register(trackSprint);
arcade.register(plinkoDrop);
arcade.register(balloonAscent);
arcade.register(iceBumper);
