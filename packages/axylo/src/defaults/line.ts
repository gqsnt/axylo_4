import { line as leanLine } from "../charts/line.js";
import { lineLegend } from "../features/legend.js";
import { lineReadout, snappedLineGuide } from "../features/readout.js";

const defaults = [lineReadout, snappedLineGuide, lineLegend] as const;

export const line = ((element, options, extras) =>
  leanLine(
    element,
    options,
    extras?.features !== undefined
      ? extras
      : {
          ...extras,
          features: defaults,
        },
  )) satisfies (
  ...args: Parameters<typeof leanLine>
) => ReturnType<typeof leanLine> as typeof leanLine;
