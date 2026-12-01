import "./style.css";
import { bar, bubble, chord, sankey } from "axylo";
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
                "Total economic output in current US dollars, ranked by region.",
                mapHost,
              ),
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
            // Ranked largest first, as the World Bank's bar view of a regional indicator.
            map: (() => {
              const order = regions.map((_, i) => i).sort((x, y) => output[y]! - output[x]!);
              return {
                label: "Regional gross domestic product, trillions of US dollars",
                orientation: "horizontal" as const,
                yAxis: { format: money },
                data: {
                  categories: order.map((i) => regions[i]!),
                  series: [{ name: "GDP", values: order.map((i) => output[i]!), color: "#0071bc" }],
                },
              };
            })(),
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
        const map = bar(mapHost, initial.map);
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
