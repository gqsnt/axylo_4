import { CRAFTED_DESIGN as design } from "../spec/v3/design.mjs";

const formatter = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export const formatAxis = (value) => formatter.format(value);

export function signals() {
  let visible, finished;
  const first = new Promise((resolve) => {
    visible = resolve;
  });
  const done = new Promise((resolve) => {
    finished = resolve;
  });
  let revision = 0;
  return {
    first,
    done,
    draw(witness = true) {
      revision++;
      if (witness) visible(true);
    },
    complete() {
      finished();
    },
    unwitnessed() {
      visible(false);
    },
    get revision() {
      return revision;
    },
  };
}

export const aligned = (kind) => ["line", "area", "bar", "candlestick"].includes(kind);

// All coordinates are local to the same positioned host as the card.
export function readoutCard(host) {
  const card = host.ownerDocument.createElement("div");
  card.className = "ref-card";
  card.setAttribute("role", "tooltip");
  card.hidden = true;
  host.appendChild(card);
  return {
    show(x, y, title, rows) {
      card.textContent = [title, ...rows].join("\n");
      card.hidden = false;
      card.style.left = Math.max(0, Math.min(x + 10, host.clientWidth - card.offsetWidth)) + "px";
      card.style.top = Math.max(0, Math.min(y + 10, host.clientHeight - card.offsetHeight)) + "px";
    },
    hide() {
      card.hidden = true;
    },
    visible: () => !card.hidden,
    destroy: () => card.remove(),
  };
}

export function craftedSurface(host) {
  host.classList.add("ref-crafted");
  const values = {
    surface: design.surface,
    ink: design.ink,
    axis: design.axis,
    grid: design.grid,
    muted: design.muted,
    focus: design.focus,
    font: design.fontFamily,
    "axis-size": design.axisFontSize + "px",
    "card-size": design.cardFontSize + "px",
    radius: design.tooltip.borderRadius + "px",
  };
  for (const [k, v] of Object.entries(values)) host.style.setProperty("--ref-" + k, v);
  return () => {
    host.classList.remove("ref-crafted");
    for (const k of Object.keys(values)) host.style.removeProperty("--ref-" + k);
  };
}
