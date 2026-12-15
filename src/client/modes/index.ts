/**
 * The arcade's Game Modes. A Game Mode becomes playable by registering here; until it does,
 * its chip shows as coming soon and the random pick skips it.
 */

import { createRegistry } from "../engine/registry";
import { marblePinball } from "./marble-pinball/engine";

export const arcade = createRegistry();

arcade.register(marblePinball);
