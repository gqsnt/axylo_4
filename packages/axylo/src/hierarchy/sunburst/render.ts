/** Sunburst drawing: rings of sectors with background separators, fitted labels, the center disc and outlines. */
import { renderMarks, familySlot, fitLabel, flushPaths, label, paint, seriesPaint, svg, TOKENS, type Driver, type RenderContext, type Rendered } from '../draw';
import { subtreeEnd } from '../tree';
import { inSector, layoutSunburst, pickSunburst, polar, sectorPath, TURN } from './layout';

/** Background between neighbouring sectors and rings, in CSS px (spec A5: at least 1 px). */
export const SEPARATOR = 1.5;

export const SUNBURST_DRIVER: Driver = {
  type: 'sunburst',
  render(ctx: RenderContext): Rendered {
    const { model: m, root, doc } = ctx;
    const radius = Math.max(0, Math.min(ctx.width, ctx.height) / 2 - 2);
    const cx = ctx.width / 2, cy = ctx.height / 2;
    const g = layoutSunburst(m, root, cx, cy, radius);
    const end = subtreeEnd(m, root);
    const sector = (path: SVGPathElement, slot: number, depth: number): void => {
      paint(path, 'fill', depth === 0 ? TOKENS.background : seriesPaint(slot));
      if (depth > 1) paint(path, 'fill-opacity', String(Math.max(0.55, 1 - 0.15 * (depth - 1))));
      paint(path, 'stroke', depth === 0 ? TOKENS.muted : TOKENS.background);
      paint(path, 'stroke-width', `${SEPARATOR}px`);
      paint(path, 'stroke-linejoin', 'round');
      ctx.marks.appendChild(path);
    };
    const append = (bin: number, d: string) => sector(svg(doc, 'path', { d }), bin % 8, 1 + Math.floor(bin / 8));
    const lh = ctx.lineHeight;
    let labelled = 0;
    function draw(paths: string[] | null, withLabels: boolean): void {
      let slot = familySlot(m, root);
      for (let i = root; i < end; i++) {
        if (m.parent[i] === 0) slot = m.sibling[i]! % 8;
        const a0 = g.a0[i]!, a1 = g.a1[i]!, r0 = g.r0[i]!, r1 = g.r1[i]!;
        const d = sectorPath(cx, cy, r0, r1, a0, a1);
        if (!d) continue;
        const depth = m.depth[i]! - m.depth[root]!;
        // A nearly full turn is painted as a full ring. Keep it in source order with the
        // sliver that it overlaps. The center also has a different fill and stroke.
        const span = a1 - a0;
        if (paths && depth && !(span >= TURN - 1e-9 && (a0 !== 0 || a1 !== TURN))) {
          const bin = Math.min(depth - 1, 3) * 8 + slot;
          paths[bin] = (paths[bin] ?? '') + d;
        } else {
          if (paths) flushPaths(ctx, paths, append);
          sector(svg(doc, 'path', { d, 'data-node': i }), slot, depth);
        }
        if (!withLabels) continue;
        if (i === root) {
          const half = Math.sqrt(Math.max(0, r1 * r1 - (lh / 2) * (lh / 2)));
          const text = fitLabel(m.labels[i]!, ctx.measure, width => width <= 2 * half - 8);
          if (text) { label(ctx, text, cx, cy, 'middle', 600); labelled++; }
          continue;
        }
        // Even a zero-advance glyph needs 4 px of horizontal padding. The outer arc bounds the
        // sector's width across its bisector; the padded label projects at least min(4, lh) onto it.
        if (r1 - r0 < lh + 2 || (a1 - a0) * r1 < Math.min(4, lh)) continue;
        const mid = (a0 + a1) / 2, rm = (r0 + r1) / 2;
        const [lx, ly] = polar(cx, cy, mid, rm);
        // A horizontal label fits when all four corners and edge midpoints of its box stay inside the sector.
        const inside = (x: number, y: number): boolean => inSector(cx, cy, r0 + 1, r1 - 1, a0, a1, x, y);
        const top = ly - lh / 2, bottom = ly + lh / 2;
        if (!inside(lx, top) || !inside(lx, bottom)) continue;
        const text = fitLabel(m.labels[i]!, ctx.measure, width => {
          const hw = width / 2 + 2, left = lx - hw, right = lx + hw;
          return inside(left, top) && inside(right, top) && inside(left, bottom) &&
            inside(right, bottom) && inside(left, ly) && inside(right, ly);
        });
        if (text) { label(ctx, text, lx, ly, 'middle'); labelled++; }
      }
      if (paths) flushPaths(ctx, paths, append);
    }
    const syncStrokes = renderMarks(ctx, root, end, i => g.a1[i]! > g.a0[i]! && g.r1[i]! > g.r0[i]!, draw);
    return {
      syncStrokes,
      labelled,
      pick: (px, py) => pickSunburst(m, g, px, py),
      anchor(node) {
        const a0 = g.a0[node]!, a1 = g.a1[node]!;
        if (Number.isNaN(a0)) return null;
        if (node === root) return { x: cx - g.ring, y: cy - g.ring, width: 2 * g.ring, height: 2 * g.ring };
        const [x, y] = polar(cx, cy, (a0 + a1) / 2, (g.r0[node]! + g.r1[node]!) / 2);
        return { x, y, width: 0, height: 0 };
      },
      outline(group, node, kind) {
        const a0 = g.a0[node]!, a1 = g.a1[node]!;
        if (Number.isNaN(a0)) return;
        // A sliver keeps a visible outline: at least 2 degrees of arc around its middle.
        const min = Math.PI / 90, span = a1 - a0;
        const from = span >= min ? a0 : Math.max(0, (a0 + a1) / 2 - min / 2), to = span >= min ? a1 : Math.min(TURN, from + min);
        const inset = kind === 'focus' ? 1.5 : 1;
        const d = sectorPath(cx, cy, Math.max(0, g.r0[node]! + (node === root ? 0 : inset)), Math.max(1, g.r1[node]! - inset), from, to);
        if (!d) return;
        const p = svg(doc, 'path', { d, 'data-outline': kind });
        paint(p, 'fill', 'none');
        paint(p, 'stroke', kind === 'focus' ? TOKENS.focus : TOKENS.text);
        paint(p, 'stroke-width', kind === 'focus' ? '3px' : '1.5px');
        group.appendChild(p);
      },
    };
  },
};

