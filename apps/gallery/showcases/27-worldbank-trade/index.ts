import "./style.css";
import { bar, bubble, chord, sankey } from "axylo";
import { choropleth, type GeoJSONFeatureCollection } from "@axylo/geo";
import { toCsv } from "axylo/export";
import {
  csvButton,
  disposer,
  el,
  fmt,
  tableToggle,
  type ShowcaseDefinition,
} from "../../shell/kit.ts";

const regions = ["North America", "Latin America", "Europe", "Africa", "Asia", "Oceania"] as const;
const regionColors = ["#00669e", "#388278", "#123f77", "#987040", "#7a5192", "#515f72"];
const gdp = [30.2, 6.7, 26.4, 3.0, 39.1, 2.0];
const trade = [
  [0, 280, 475, 76, 550, 61],
  [491, 0, 104, 35, 217, 14],
  [661, 148, 0, 217, 792, 75],
  [87, 34, 242, 0, 171, 13],
  [1090, 269, 865, 240, 0, 120],
  [43, 16, 49, 9, 223, 0],
];
const outlines: readonly (readonly (readonly [number, number])[])[] = [
  [
    [-168, 66],
    [-149, 61],
    [-133, 53],
    [-124, 48],
    [-117, 32],
    [-106, 23],
    [-99, 20],
    [-97, 28],
    [-83, 30],
    [-80, 25],
    [-74, 43],
    [-66, 47],
    [-59, 52],
    [-68, 61],
    [-84, 66],
    [-94, 74],
    [-125, 72],
    [-151, 71],
    [-168, 66],
  ],
  [
    [-98, 19],
    [-86, 19],
    [-82, 10],
    [-76, 8],
    [-70, 12],
    [-59, 7],
    [-50, 2],
    [-35, -6],
    [-42, -23],
    [-53, -35],
    [-65, -55],
    [-74, -49],
    [-71, -31],
    [-76, -17],
    [-81, -5],
    [-78, 3],
    [-84, 8],
    [-91, 16],
    [-98, 19],
  ],
  [
    [-10, 36],
    [-9, 43],
    [-4, 48],
    [-8, 55],
    [-5, 59],
    [1, 54],
    [10, 56],
    [8, 62],
    [17, 69],
    [29, 71],
    [41, 66],
    [46, 58],
    [40, 48],
    [31, 44],
    [29, 39],
    [22, 36],
    [14, 39],
    [5, 43],
    [-3, 37],
    [-10, 36],
  ],
  [
    [-17, 15],
    [-11, 31],
    [-5, 36],
    [11, 37],
    [21, 33],
    [33, 31],
    [37, 22],
    [51, 11],
    [43, -1],
    [40, -14],
    [31, -29],
    [20, -35],
    [12, -28],
    [11, -17],
    [7, -5],
    [-4, 5],
    [-13, 8],
    [-17, 15],
  ],
  [
    [30, 41],
    [39, 47],
    [46, 59],
    [43, 67],
    [66, 72],
    [92, 75],
    [122, 73],
    [146, 70],
    [172, 66],
    [162, 58],
    [146, 54],
    [143, 44],
    [134, 32],
    [122, 25],
    [116, 9],
    [105, 1],
    [98, 11],
    [91, 22],
    [85, 19],
    [78, 8],
    [73, 14],
    [69, 24],
    [60, 26],
    [52, 16],
    [44, 12],
    [39, 20],
    [35, 31],
    [30, 41],
  ],
  [
    [112, -24],
    [116, -15],
    [127, -14],
    [136, -12],
    [141, -17],
    [146, -16],
    [154, -26],
    [151, -36],
    [145, -40],
    [137, -35],
    [128, -32],
    [116, -35],
    [112, -24],
  ],
];
const world: GeoJSONFeatureCollection = {
  type: "FeatureCollection",
  features: regions.map((name, i) => ({
    type: "Feature",
    id: name,
    properties: { name },
    geometry: {
      type: "MultiPolygon",
      coordinates: [
        [outlines[i]!],
        ...(i === 0
          ? [
              [
                [
                  [-73, 77],
                  [-53, 83],
                  [-22, 80],
                  [-22, 72],
                  [-43, 60],
                  [-61, 67],
                  [-73, 77],
                ],
              ],
            ]
          : []),
        ...(i === 4
          ? [
              [
                [
                  [130, 31],
                  [136, 35],
                  [142, 44],
                  [146, 43],
                  [141, 35],
                  [132, 31],
                  [130, 31],
                ],
              ],
            ]
          : []),
        ...(i === 5
          ? [
              [
                [
                  [166, -46],
                  [173, -42],
                  [176, -37],
                  [179, -38],
                  [175, -45],
                  [170, -47],
                  [166, -46],
                ],
              ],
            ]
          : []),
      ],
    },
  })),
};
const breaks = [5, 15, 25, 35];
const shades = ["#d7eaf6", "#9dcae6", "#5a9ec9", "#1d71a9", "#00365c"];
const money = (value: number) => `$${fmt.num.format(value)}T`;
const billions = (value: number) => `$${fmt.int.format(value)}B`;

function snapshot(year: string) {
  const prior = year === "2023";
  const matrix = trade.map((row, i) =>
    row.map((value, j) => (prior ? Math.round(value * (0.9 + ((i + j) % 4) * 0.02)) : value)),
  );
  const exports = Float64Array.from(matrix, (row) => row.reduce((sum, value) => sum + value, 0));
  const imports = Float64Array.from(regions, (_, j) =>
    matrix.reduce((sum, row) => sum + row[j]!, 0),
  );
  const output = gdp.map((value, i) =>
    prior ? Math.round(value * (0.94 + (i % 3) * 0.01) * 10) / 10 : value,
  );
  return { matrix, exports, imports, output };
}

const showcase: ShowcaseDefinition = {
  id: "27",
  title: "World Bank — Global Trade & GDP Flows",
  lede: "Explore how trade and economic output vary across six world regions.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Interregional merchandise flows, gross domestic product, and trade balances.",
      render(ctx) {
        ctx.root.classList.add("sc-27");
        const cleanup = disposer();
        const mapHost = el("div", "wb-map");
        const flowHost = el("div", "wb-flow");
        const chordHost = el("div", "wb-chord");
        const balanceHost = el("div", "wb-balance");
        const bubbleHost = el("div", "wb-bubble");
        const year = el("select", "wb-select");
        for (const value of ["2024", "2023"]) {
          const option = el("option", "", value);
          option.value = value;
          year.append(option);
        }
        const totals = el("dl", "wb-totals");
        const balanceActions = el("div", "wb-actions");
        const mapKey = el(
          "ol",
          "wb-map-key",
          ...["Under $5T", "$5–15T", "$15–25T", "$25–35T", "$35T and above"].map((label, i) =>
            el("li", `wb-bin-${i}`, label),
          ),
        );
        const story = (
          title: string,
          description: string,
          host: HTMLElement,
          actions?: HTMLElement,
        ) =>
          el(
            "section",
            "wb-story",
            el(
              "header",
              "wb-story-head",
              el("div", "", el("h2", "", title), el("p", "", description)),
              actions,
            ),
            host,
          );

        ctx.root.append(
          el(
            "header",
            "wb-mast",
            el("span", "wb-globe", "◎"),
            el("strong", "", "World Bank"),
            el("span", "wb-mast-label", "Data Explorer"),
          ),
          el(
            "div",
            "wb-hero",
            el(
              "div",
              "wb-container",
              el("p", "wb-breadcrumb", "Data  /  Trade & competitiveness"),
              el("h1", "", "Global Trade & GDP Flows"),
              el(
                "p",
                "wb-intro",
                "Follow merchandise across regional borders and compare the size and trade balance of each economy.",
              ),
            ),
          ),
          el(
            "div",
            "wb-container wb-body",
            el(
              "aside",
              "wb-context",
              el("label", "wb-period", el("strong", "", "Reporting year"), year),
              totals,
              el("p", "wb-source", "Illustrative data · Current US dollars · Six world regions"),
            ),
            el(
              "div",
              "wb-atlas",
              story(
                "Regional GDP",
                "Total economic output in current US dollars. Boundaries are schematic.",
                mapHost,
              ),
              mapKey,
            ),
            story(
              "Global merchandise flows",
              "Origin and destination by region, in billions of US dollars.",
              flowHost,
            ),
            el(
              "div",
              "wb-pair",
              story(
                "Bilateral trade",
                "Ribbons show merchandise flows between partner regions.",
                chordHost,
              ),
              story(
                "Trade balance",
                "Merchandise exports minus imports, in billions of US dollars.",
                balanceHost,
                balanceActions,
              ),
            ),
            story(
              "Output and trade exposure",
              "Bubble area represents GDP. Position shows imports and exports.",
              bubbleHost,
            ),
          ),
        );

        const options = (selected: string) => {
          const { matrix, exports, imports, output } = snapshot(selected);

          return {
            totalGdp: output.reduce((a, b) => a + b, 0),
            totalFlows: exports.reduce((a, b) => a + b, 0),
            map: {
              label: "Regional gross domestic product",
              topology: world,
              projection: "equalEarth" as const,
              values: Object.fromEntries(regions.map((name, i) => [name, output[i]!])),
              breaks,
              bins: shades.length,
              colors: shades,
              stroke: "#ffffff",
              strokeWidth: 1.2,
              padding: 14,
              valueLabel: "GDP",
              formatValue: money,
            },
            flow: {
              label: "Interregional merchandise trade",
              nodePadding: 16,
              nodes: ["Exports", "Imports"].flatMap((role) =>
                regions.map((name, i) => ({
                  id: `${role} ${i}`,
                  label: name,
                  color: regionColors[i]!,
                })),
              ),
              links: matrix.flatMap((row, i) =>
                row.flatMap((value, j) =>
                  value
                    ? [
                        {
                          source: `Exports ${i}`,
                          target: `Imports ${j}`,
                          value,
                          color: regionColors[i]!,
                        },
                      ]
                    : [],
                ),
              ),
            },
            bilateral: {
              label: "Bilateral trade by region",
              labels: regions,
              matrix,
              colors: regionColors,
            },
            balance: {
              label: "Net merchandise trade in billions of US dollars",
              data: {
                categories: regions,
                series: [
                  {
                    name: "Net exports",
                    values: Float64Array.from(exports, (value, i) => value - imports[i]!),
                    color: "#0071bc",
                  },
                ],
              },
              orientation: "horizontal" as const,
            },
            exposure: {
              label: "Regional GDP by exports and imports",
              xAxis: { label: "Exports", format: billions },
              yAxis: { label: "Imports", format: billions },
              maxRadius: 19,
              series: regions.map((name, i) => ({
                name,
                labels: [name],
                x: exports.subarray(i, i + 1),
                y: imports.subarray(i, i + 1),
                size: [output[i]!],
                color: regionColors[i]!,
              })),
            },
          };
        };
        const initial = options(year.value);
        const map = choropleth(mapHost, initial.map);
        const flow = sankey(flowHost, initial.flow);
        const bilateral = chord(chordHost, initial.bilateral);
        const balance = bar(balanceHost, initial.balance);
        const exposure = bubble(bubbleHost, initial.exposure);
        for (const chart of [map, flow, bilateral, balance, exposure]) cleanup.add(chart);

        const showTotals = ({ totalGdp, totalFlows }: ReturnType<typeof options>) => {
          const stat = (label: string, value: string) =>
            el("div", "", el("dt", "", label), el("dd", "", value));
          totals.replaceChildren(
            stat("Combined GDP", money(totalGdp)),
            stat("Interregional exports", money(totalFlows / 1000)),
          );
        };
        showTotals(initial);
        totals.setAttribute("aria-live", "polite");
        balanceActions.append(
          tableToggle(balance),
          csvButton("trade-balance", () => toCsv(balance)),
        );
        const changeYear = () => {
          const next = options(year.value);
          map.update(next.map);
          flow.update(next.flow);
          bilateral.update(next.bilateral);
          balance.update(next.balance);
          exposure.update(next.exposure);
          showTotals(next);
        };
        year.addEventListener("change", changeYear);
        cleanup.add(() => year.removeEventListener("change", changeYear));
        return cleanup.run;
      },
    },
  ],
};
export default showcase;
