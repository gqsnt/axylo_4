import { line as leanLine } from "../charts/line.js";
import { lineLegend } from "../features/legend.js";
import { lineReadout, snappedLineGuide } from "../features/readout.js";

let defaults:
  | readonly [
      ReturnType<typeof lineReadout>,
      ReturnType<typeof snappedLineGuide>,
      ReturnType<typeof lineLegend>,
    ]
  | undefined;

export const line = ((element, options, extras) =>
  leanLine(
    element,
    options,
    extras?.features !== undefined
      ? extras
      : {
          ...extras,
          features: (defaults ??= [lineReadout(), snappedLineGuide(), lineLegend()]),
        },
  )) satisfies (
  ...args: Parameters<typeof leanLine>
) => ReturnType<typeof leanLine> as typeof leanLine;
