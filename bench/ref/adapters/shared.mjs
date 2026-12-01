export const PALETTE = [
  "#3269c8",
  "#0c8875",
  "#be542d",
  "#8b53bb",
  "#a87812",
  "#2c8ca4",
  "#bf4a79",
  "#596a80",
];
export const INK = "#36475d";
export const GRID = "#e3e9f1";
export const FONT = "system-ui, sans-serif";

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
