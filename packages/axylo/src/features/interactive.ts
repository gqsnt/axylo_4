// axylo/features/interactive: the common pointer pair in one call; its own subpath so `axylo` stays 0 B without it.
import { crosshair, type CrosshairOptions } from "./crosshair.js";
import { tooltip, type TooltipOptions } from "./tooltip.js";

export interface InteractiveOptions {
  readonly tooltip?: TooltipOptions;
  readonly crosshair?: CrosshairOptions;
}

/**
 * `[tooltip(), crosshair()]`, so `line(el, opts, { features: interactive() })` reads and snaps in one call.
 * Both features share the readout's pointer frame. The guide is anchored to the active datum unless `crosshair.snap` says otherwise.
 */
export function interactive(opts: InteractiveOptions = {}) {
  return [tooltip(opts.tooltip), crosshair({ snap: true, ...opts.crosshair })] as const;
}
