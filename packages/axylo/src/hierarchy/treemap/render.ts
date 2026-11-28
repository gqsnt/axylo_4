/** Treemap drawing: tiles, branch headers, fitted labels and outlines over the squarified layout. */
import { renderMarks, familySlot, fitLabel, flushPaths, label, paint, pathNumber, round, seriesPaint, svg, TOKENS, type Driver, type RenderContext, type Rendered } from '../draw';
import { childAt, childCount, isPositive, subtreeEnd } from '../tree';
import { layoutTreemap, pickTreemap } from './layout';

const PAD = 4;
/** One CSS px of background between neighbouring tiles (spec A5). */
const SEPARATOR = 1;

export const TREEMAP_DRIVER: Driver = {
  type: 'treemap',
  render(ctx: RenderContext): Rendered {
    const { model: m, root, doc } = ctx;
    const header = Math.ceil(ctx.lineHeight + 4);
    const g = layoutTreemap(m, root, { x: 0, y: 0, width: ctx.width, height: ctx.height }, { header, padding: 2 });
    const end = subtreeEnd(m, root);
    const first = childCount(m, root) > 0 || !isPositive(m, root) ? root + 1 : root;
    const tile = (element: SVGElement, branch: boolean, slot: number): void => {
      paint(element, 'fill', branch ? TOKENS.background : seriesPaint(slot));
      paint(element, 'stroke', branch ? TOKENS.muted : TOKENS.background);
      paint(element, 'stroke-width', `${SEPARATOR}px`);
      // The SVG export retains presentation attributes when it strips inline styles.
      element.setAttribute('vector-effect', 'non-scaling-stroke');
      paint(element, 'vector-effect', 'non-scaling-stroke');
      ctx.marks.appendChild(element);
    };
    const append = (slot: number, d: string) => tile(svg(doc, 'path', { d }), false, slot);
    let labelled = 0;
    function draw(paths: string[] | null, withLabels: boolean): void {
      // Leaves strictly inset in a family of leaves cannot touch any later branch's paint.
      // These families can share palette paths across the whole view.
      const insetPaths: string[] = [];
      let insetEnd = 0;
      let slot = familySlot(m, root);
      for (let i = first; i < end; i++) {
        if (m.parent[i] === 0) slot = m.sibling[i]! % 8;
        const x = g.x[i]!, y = g.y[i]!, w = g.w[i]!, h = g.h[i]!;
        if (!(w > 0 && h > 0)) continue;
        const children = childCount(m, i);
        const branch = children > 0;
        if (paths && !branch) {
          const rw = pathNumber(w), rh = pathNumber(h);
          // A zero-width <rect> paints nothing. A degenerate closed path would still paint its stroke.
          const bins = i < insetEnd ? insetPaths : paths;
          if (rw !== '0' && rh !== '0') bins[slot] = (bins[slot] ?? '') + `M${pathNumber(x)},${pathNumber(y)}h${rw}v${rh}h-${rw}Z`;
        } else {
          // The branch paints its whole box below its children, including when their inset is zero.
          if (paths) {
            flushPaths(ctx, paths, append);
            const last = childAt(m, i, children - 1);
            if (g.header[i]! > SEPARATOR && g.inner[i * 4]! - x > SEPARATOR &&
                last === i + children && !childCount(m, last)) insetEnd = last + 1;
          }
          tile(svg(doc, 'rect', { x: round(x), y: round(y), width: round(w), height: round(h), 'data-node': i }), branch, slot);
        }
        if (!withLabels) continue;
        if (branch) {
          const head = g.header[i]!;
          if (head <= 0) continue;
          const text = fitLabel(m.labels[i]!, ctx.measure, width => width <= w - 2 * PAD);
          if (text) { label(ctx, text, x + PAD, y + head / 2, 'start', 600); labelled++; }
        } else if (h >= ctx.lineHeight + 2 * PAD && w >= 2 * PAD + 8) {
          const text = fitLabel(m.labels[i]!, ctx.measure, width => width <= w - 2 * PAD);
          if (text) { label(ctx, text, x + PAD, y + PAD + ctx.lineHeight / 2, 'start'); labelled++; }
        }
      }
      if (paths) {
        flushPaths(ctx, paths, append);
        flushPaths(ctx, insetPaths, append);
      }
    }
    const syncStrokes = renderMarks(ctx, first, end, i => round(g.w[i]!) > 0 && round(g.h[i]!) > 0, draw);
    return {
      syncStrokes,
      labelled,
      pick: (px, py) => pickTreemap(m, g, px, py),
      anchor(node) {
        const w = g.w[node]!, h = g.h[node]!;
        if (!(w >= 0) || !(h >= 0) || Number.isNaN(g.x[node]!)) return null;
        return { x: g.x[node]!, y: g.y[node]!, width: w, height: h };
      },
      outline(group, node, kind) {
        const w = g.w[node]!, h = g.h[node]!;
        if (Number.isNaN(g.x[node]!)) return;
        // A tile too small to see still gets a visible ring: at least 4 CSS px, centered on it.
        const ow = Math.max(4, w), oh = Math.max(4, h);
        const inset = kind === 'focus' ? 1.5 : 1;
        const r = svg(doc, 'rect', {
          x: round(g.x[node]! + (w - ow) / 2 + inset), y: round(g.y[node]! + (h - oh) / 2 + inset),
          width: round(Math.max(1, ow - 2 * inset)), height: round(Math.max(1, oh - 2 * inset)), 'data-outline': kind,
        });
        paint(r, 'fill', 'none');
        paint(r, 'stroke', kind === 'focus' ? TOKENS.focus : TOKENS.text);
        paint(r, 'stroke-width', kind === 'focus' ? '3px' : '1.5px');
        group.appendChild(r);
      },
    };
  },
};
