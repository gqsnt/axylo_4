// Internal helper shared by zoom and brush to preserve committed streamed columns on fallback update().
import type { LineOptions, LineState } from "../charts/line.js";
import { internalsOf } from "../shell/runtime.js";

export function committedLineData(chart: object): LineOptions["data"] | null {
  const st = internalsOf(chart)?.state() as LineState | null | undefined;
  if (!st?.x || !st.ys || !Array.isArray(st.options?.data?.series)) return null;
  const n = st.n;
  const cut = (c: ArrayLike<number>): ArrayLike<number> =>
    c.length === n ? c : c instanceof Float64Array ? c.subarray(0, n) : Array.prototype.slice.call(c, 0, n);
  return {
    x: cut(st.x),
    series: st.ys.map((values, i) => {
      const s = st.options.data.series[i];
      return {
        name: st.names[i],
        values: cut(values),
        color: s?.color,
        ...(s?.dash ? { dash: s.dash } : {}),
      };
    }),
  };
}
