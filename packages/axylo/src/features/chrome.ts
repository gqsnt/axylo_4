// axylo/features/chrome
import { elementRoot } from "../theme/root.js";
import {
  adoptFeelCss,
  AXYLO_FEEL_TITLE_CSS,
  AXYLO_FEEL_FULL_LEGEND_CSS,
} from "../theme/feel-css.js";
import { createLegend, createTitle, type LegendOptions, type TitleOptions } from "./chrome-core.js";

import { legendColor } from "./legend.js";

export { annotations } from "./chrome-core.js";
export type {
  AnnotationItem,
  AnnotationsCapability,
  AnnotationsOptions,
  BandAnnotation,
  ChromeHost,
  LegendCapability,
  LegendItem,
  LegendOptions,
  LineAnnotation,
  PointAnnotation,
  TitleCapability,
  TitleOptions,
} from "./chrome-core.js";

export function legend(opts?: LegendOptions): ReturnType<typeof createLegend> {
  return createLegend(legendColor, opts, (element) => {
    adoptFeelCss(elementRoot(element), AXYLO_FEEL_FULL_LEGEND_CSS);
  });
}

export function title(opts: TitleOptions): ReturnType<typeof createTitle> {
  return createTitle(opts, (element) => {
    adoptFeelCss(elementRoot(element), AXYLO_FEEL_TITLE_CSS);
  });
}
