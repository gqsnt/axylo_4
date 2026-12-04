// axylo/features/interactive: the common pointer pair in one call; its own subpath so `axylo` stays 0 B without it.
import { adoptReadoutCss } from "../theme/feel-css.js";
import { createInteractive, type InteractiveOptions } from "./readout.js";

export type { InteractiveOptions } from "./readout.js";

/**
 * `[tooltip(), crosshair()]`, so `line(el, opts, { features: interactive() })` reads and snaps in one call.
 * Both features share the readout's pointer frame. The guide is anchored to the active datum unless `crosshair.snap` says otherwise.
 */
export function interactive(opts?: InteractiveOptions): ReturnType<typeof createInteractive> {
  return createInteractive(opts, adoptReadoutCss);
}
