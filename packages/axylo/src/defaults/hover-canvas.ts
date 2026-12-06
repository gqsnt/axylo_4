import { beside, MAX_ROWS } from "../features/readout.js";
import type { ColumnOverlay } from "../features/pointer-frame.js";
import type { MountRecord } from "../shell/runtime.js";

/** Only active pointer inspection needs a backing store. Keyboard and pinning use the native readout. */
export function hoverCanvas(inner: MountRecord): ColumnOverlay | undefined {
  const { svg } = inner;
  const doc = svg.ownerDocument;
  const view = doc.defaultView;
  const stage = svg.parentElement;
  if (!view?.getComputedStyle || !stage?.matches?.(".axylo-stage")) return;
  let forced: MediaQueryList | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let ctx: CanvasRenderingContext2D | null | undefined;
  let style: ReturnType<typeof readStyle> | undefined;
  let active = false;
  let w = 0,
    h = 0,
    dpr = 0;
  let x = 0,
    y = 0,
    boxWidth = 0,
    boxHeight = 0;
  let guide = 0,
    top = 0,
    bottom = 0;
  let colors: Map<string, string> | undefined;
  let card: HTMLCanvasElement | undefined;
  let cardKey = "";

  function readStyle() {
    const probe = doc.createElement("div");
    probe.className = "axylo-tooltip";
    probe.style.cssText =
      "visibility:hidden;stroke:var(--axylo-axis,var(--axylo-default-axis,#5f6470));" +
      "fill:var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background,#fff)))";
    stage!.append(probe);
    const css = view!.getComputedStyle(probe);
    const {
      color,
      backgroundColor,
      backgroundImage,
      borderTopColor,
      stroke,
      fill,
      fontFamily,
      fontSize,
      direction,
    } = css;
    const line = parseFloat(css.lineHeight);
    probe.remove();
    colors?.clear();
    return {
      probe,
      color,
      backgroundColor,
      borderTopColor,
      stroke,
      fill,
      line: backgroundImage === "none" ? line : 0,
      rtl: direction === "rtl",
      regular: fontSize + " " + fontFamily,
      bold: "600 " + fontSize + " " + fontFamily,
    };
  }

  function resolve(paint: string): string {
    if (paint[0] === "#") return paint;
    const cache = (colors ??= new Map());
    let resolved = cache.get(paint);
    if (resolved === undefined) {
      const probe = style!.probe;
      probe.style.color = paint;
      stage!.append(probe);
      resolved = view!.getComputedStyle(probe).color;
      probe.remove();
      cache.set(paint, resolved);
    }
    return resolved;
  }

  function erase(): void {
    if (!active) return;
    ctx!.clearRect(guide - 10, top - 10, 20, bottom - top + 20);
    ctx!.clearRect(x - 24, y - 24, boxWidth + 48, boxHeight + 48);
  }

  return {
    get active() {
      return active;
    },
    clear() {
      if (active) {
        canvas!.remove();
        canvas!.width = canvas!.height = 0;
        active = false;
        style = undefined;
        colors?.clear();
      }
    },
    contains(px, py) {
      return active && px >= x && px < x + boxWidth && py >= y && py < y + boxHeight;
    },
    paint(header, rows, px, py, width, height, point) {
      if (width < 200 || height < 120) return false;
      forced ??= view.matchMedia?.("(forced-colors: active)");
      if (forced?.matches || rows.some((row) => /url\(/i.test(row.color))) return false;
      if (!canvas) {
        canvas = doc.createElement("canvas");
        ctx = canvas.getContext?.("2d");
        if (ctx?.roundRect) {
          canvas.className = "axylo-hover-canvas";
          canvas.setAttribute("aria-hidden", "true");
          canvas.style.cssText =
            "position:absolute;inset:0 auto auto 0;z-index:3;pointer-events:none;contain:strict;transform:translateZ(0)";
        }
      }
      if (!ctx?.roundRect) return false;
      const ratio = view.devicePixelRatio || 1;
      const marks = inner.driver.hoverColumn?.(
        inner.state(),
        rows[0]!.index,
        rows.map((row) => row.seriesIndex),
      );
      if (!marks) return false;
      const count = Math.min(rows.length, MAX_ROWS);
      const more = rows.length > count ? `+${rows.length - count} more` : "";
      if (w !== width || h !== height || dpr !== ratio) style = undefined;
      const { line, rtl, regular, bold, color, backgroundColor, borderTopColor, stroke, fill } =
        (style ??= readStyle());
      const heightNeeded = Math.ceil(18 + line * (1 + count + Number(!!more)));
      if (!line || rtl || heightNeeded > height || /[\r\n]/.test(header)) return false;
      ctx.font = bold;
      let needed = ctx.measureText(header).width;
      ctx.font = regular;
      for (let k = 0; k < count; k++) {
        const { name, value } = rows[k]!;
        if (/[\r\n]/.test(name + value)) return false;
        needed = Math.max(needed, 24 + ctx.measureText(name).width + ctx.measureText(value).width);
      }
      const widthNeeded = Math.ceil(22 + Math.max(needed, ctx.measureText(more).width));
      if (widthNeeded > Math.min(320, width)) return false;
      // The card's Gaussian shadow is the costliest part of a move, so it is drawn once per size and theme and
      // blitted. Without an offscreen context the native readout takes over, as without roundRect.
      const key = [widthNeeded, heightNeeded, ratio, backgroundColor, borderTopColor] + "";
      if (key !== cardKey) {
        const c = (card ??= doc.createElement("canvas")).getContext?.("2d");
        if (!c?.roundRect) return false;
        // Margins hold the blur (sigma 6) and its 5px downward offset.
        card.width = Math.ceil((widthNeeded + 36) * ratio);
        card.height = Math.ceil((heightNeeded + 38) * ratio);
        c.setTransform(ratio, 0, 0, ratio, 0, 0);
        c.roundRect(18, 14, widthNeeded, heightNeeded, 10);
        c.fillStyle = backgroundColor;
        c.shadowColor = "#0003";
        c.shadowBlur = 12;
        c.shadowOffsetY = 5;
        c.fill();
        c.shadowColor = "transparent";
        c.strokeStyle = borderTopColor;
        c.stroke();
        cardKey = key;
      }

      erase();
      if (!active || width !== w || height !== h || ratio !== dpr) {
        canvas.style.width = width + "px";
        canvas.style.height = height + "px";
        canvas.width = Math.ceil(width * ratio);
        canvas.height = Math.ceil(height * ratio);
        ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
        if (!active) stage.append(canvas);
        w = width;
        h = height;
        dpr = ratio;
      }
      ctx.textBaseline = "middle";
      x = beside(px, widthNeeded, width);
      y = beside(py, heightNeeded, height);
      boxWidth = widthNeeded;
      boxHeight = heightNeeded;
      guide = marks.x;
      top = marks.top;
      bottom = top + marks.height;
      ctx.beginPath();
      ctx.moveTo(guide, top);
      ctx.lineTo(guide, bottom);
      ctx.lineWidth = 1;
      ctx.strokeStyle = stroke;
      ctx.globalAlpha = 0.5;
      ctx.stroke();
      for (const dot of marks.dots) {
        const paint = resolve(dot.color);
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, 6.5, 0, 2 * Math.PI);
        ctx.strokeStyle = paint;
        ctx.lineWidth = 3;
        ctx.globalAlpha = 0.22;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, point?.x === dot.x && point.y === dot.y ? 5 : 4, 0, 2 * Math.PI);
        ctx.fillStyle = paint;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = fill;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(card!, x - 18, y - 14, card!.width / ratio, card!.height / ratio);
      let textY = y + 9 + line / 2;
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.font = bold;
      ctx.fillText(header, x + 11, textY);
      ctx.font = regular;
      for (let k = 0; k < count; k++) {
        const row = rows[k]!;
        textY += line;
        ctx.beginPath();
        ctx.arc(x + 15, textY, 4, 0, 2 * Math.PI);
        ctx.fillStyle = resolve(row.color);
        ctx.fill();
        ctx.fillStyle = color;
        ctx.textAlign = "left";
        ctx.fillText(row.name, x + 27, textY);
        ctx.textAlign = "right";
        ctx.fillText(row.value, x + boxWidth - 11, textY);
      }
      if (more) {
        ctx.textAlign = "left";
        ctx.fillText(more, x + 11, textY + line);
      }
      active = true;
      return true;
    },
  };
}
