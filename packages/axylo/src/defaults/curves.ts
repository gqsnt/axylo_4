import { groupGridRules, groupedGrids, type Plot } from "../charts/cartesian-core.js";
import type { LineState } from "../charts/line.js";
import { setAttr } from "../shell/runtime.js";

/** Only the stock feature stack owns the mark coordinates. */
export function resizeCurves(svg: SVGSVGElement, line: boolean): () => void {
  let basis: Plot | null = null;
  let marks: Element;
  let revision: object;
  let previous: string | null;
  const transform = (group: Element, matrix: string | null) => {
    // A data repaint only has resize attributes to clear after an actual scale.
    if (group === marks && matrix === previous) return;
    previous = matrix;
    for (const series of group.children) {
      setAttr(series, "transform", matrix);
      const stroke = line ? series : series.children[1];
      if (stroke) setAttr(stroke, "vector-effect", matrix ? "non-scaling-stroke" : null);
    }
  };
  groupGridRules(svg, (group, plot, state, sizeOnly) => {
    if (line && plot) {
      const { n, options } = state as LineState;
      if (n > plot.width || options.data.series.some(({ dash }) => dash)) plot = null;
    }
    // Reuse an equal-height basis only when x scaling cannot magnify the
    // coordinate rounding. A wider frame becomes the next basis.
    if (
      sizeOnly &&
      group.children.length &&
      group === marks &&
      state === revision &&
      basis &&
      plot?.height === basis.height &&
      plot.width <= basis.width
    ) {
      const sx = plot.width / basis.width;
      transform(
        group,
        sx === 1 && plot.left === basis.left
          ? null
          : `matrix(${sx} 0 0 1 ${plot.left - sx * basis.left} 0)`,
      );
      return true;
    }
    transform(group, null);
    basis = plot;
    marks = group;
    revision = state;
    return false;
  });
  return () => {
    groupedGrids.delete(svg);
  };
}
