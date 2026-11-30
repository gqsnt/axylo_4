import "./style.css";
import { bar, barDriver, icicle, sunburst, treemapDriver, waterfall } from "axylo";
import { toCsv } from "axylo/export";
import { interactive } from "axylo/features/interactive";
import { renderToString } from "@axylo/ssr";
import { hydrate } from "@axylo/ssr/client";
import { registerAxyloChart, type AxyloChartElement } from "@axylo/web-components";
import { csvButton, disposer, el, tableToggle, type ShowcaseDefinition } from "../../shell/kit.ts";

const departments = [
  {
    id: "public-safety",
    label: "Public Safety",
    color: "safety",
    programs: [
      ["Fire & Rescue", 82],
      ["Police", 147],
      ["Emergency Management", 16],
    ],
  },
  {
    id: "transport",
    label: "Transportation",
    color: "transport",
    programs: [
      ["Street Maintenance", 92],
      ["Transit", 69],
      ["Traffic Safety", 17],
    ],
  },
  {
    id: "housing",
    label: "Housing & Community",
    color: "housing",
    programs: [
      ["Affordable Housing", 73],
      ["Community Grants", 41],
    ],
  },
  {
    id: "parks",
    label: "Parks & Recreation",
    color: "parks",
    programs: [
      ["Parks", 48],
      ["Recreation Centers", 29],
    ],
  },
  {
    id: "administration",
    label: "Administration",
    color: "administration",
    programs: [
      ["Finance & Technology", 55],
      ["City Services", 30],
    ],
  },
  {
    id: "libraries",
    label: "Libraries & Culture",
    color: "libraries",
    programs: [
      ["Libraries", 32],
      ["Cultural Programs", 17],
    ],
  },
] as const;
const budgetTree = {
  id: "budget",
  label: "FY 2026 appropriations",
  children: departments.map((department) => ({
    id: department.id,
    label: department.label,
    children: department.programs.map(([label, value], i) => ({
      id: `${department.id}-${i}`,
      label,
      value,
    })),
  })),
};
const budget = departments.reduce(
  (total, department) =>
    total + department.programs.reduce<number>((sum, [, value]) => sum + value, 0),
  0,
);
const amount = (value: number) => `$${value}M`;
const years = ["2022", "2023", "2024", "2025", "2026"];
const revenue = {
  label: "General fund revenue by fiscal year, in millions of dollars",
  data: {
    categories: years,
    series: [
      { name: "Local taxes", values: [385, 412, 430, 452, 476], color: "#155e75" },
      { name: "Grants and other", values: [165, 181, 196, 223, 269], color: "#41a293" },
    ],
  },
  mode: "stacked" as const,
  yAxis: { format: amount },
};
const allocation = {
  label: "Department and program appropriations in millions of dollars",
  data: budgetTree,
};

function component(label: string, values: readonly number[], shadow: boolean): AxyloChartElement {
  const chart = document.createElement("axylo-chart") as AxyloChartElement;
  chart.className = "city-embedded-chart";
  chart.shadow = shadow;
  chart.driver = barDriver;
  chart.options = {
    label,
    yAxis: { format: amount },
    data: {
      categories: years,
      series: [{ name: label, values, color: shadow ? "#258677" : "#155e75" }],
    },
  };
  chart.features = interactive();
  return chart;
}

const showcase: ShowcaseDefinition = {
  id: "29",
  title: "Open City Budget — SSR & Web Components",
  lede: "Explore a civic budget through a hydrated chart, custom elements, and downloadable tables.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "FY 2026 appropriations, five-year general fund revenue, and reusable chart embeds.",
      render(ctx) {
        ctx.root.classList.add("sc-29");
        registerAxyloChart();
        const cleanup = disposer();
        const allocationHost = el("div", "city-treemap");
        const hierarchyHost = el("div", "city-icicle");
        const shareHost = el("div", "city-sunburst");
        const revenueHost = el("div", "city-revenue");
        const changeHost = el("div", "city-waterfall");
        const actions = el("div", "city-actions");
        const revenueActions = el("div", "city-actions");
        const hydrationStatus = el("p", "city-hydration", "Pre-rendered treemap");
        hydrationStatus.setAttribute("role", "status");
        const light = component("Local tax revenue", revenue.data.series[0]!.values, false);
        const shadow = component("Grants and other revenue", revenue.data.series[1]!.values, true);
        const legend = el(
          "ul",
          "city-legend",
          ...departments.map((department) =>
            el(
              "li",
              `city-${department.color}`,
              department.label,
              el(
                "strong",
                "",
                amount(department.programs.reduce<number>((sum, [, value]) => sum + value, 0)),
              ),
            ),
          ),
        );
        const nav = el(
          "nav",
          "city-nav",
          ...[
            ["Appropriations", "city-appropriations"],
            ["Revenue", "city-revenue"],
            ["Embeds", "city-embeds"],
          ].map(([label, id]) => {
            const button = el("button", "", label);
            button.type = "button";
            button.addEventListener("click", () =>
              ctx.root.querySelector<HTMLElement>(`#${id}`)?.focus(),
            );
            return button;
          }),
        );
        nav.setAttribute("aria-label", "Budget sections");

        const appropriationsHeading = el("h2", "", "Department appropriations");
        appropriationsHeading.id = "city-appropriations";
        appropriationsHeading.tabIndex = -1;
        const revenueHeading = el("h2", "", "General fund revenue");
        revenueHeading.id = "city-revenue";
        revenueHeading.tabIndex = -1;
        const embedsHeading = el("h2", "", "Embeddable revenue charts");
        embedsHeading.id = "city-embeds";
        embedsHeading.tabIndex = -1;
        ctx.root.append(
          el(
            "header",
            "city-mast",
            el(
              "div",
              "city-brand",
              el("span", "city-mark", "▥"),
              el("strong", "", "Open City Budget"),
            ),
            nav,
            el("span", "city-fy", "FISCAL YEAR 2026"),
          ),
          el(
            "div",
            "city-hero",
            el(
              "div",
              "",
              el("p", "city-kicker", "FINANCE DEPARTMENT  /  GENERAL FUND"),
              el("h1", "", "Where the city invests"),
              el(
                "p",
                "city-intro",
                "Explore approved spending by department and follow five years of revenue.",
              ),
            ),
            el(
              "div",
              "city-total",
              el("span", "", "FY 2026 appropriations"),
              el("strong", "", amount(budget)),
              el("span", "", "Illustrative municipal budget"),
            ),
          ),
          el(
            "div",
            "city-main",
            el(
              "section",
              "city-section",
              el(
                "header",
                "city-section-head",
                el(
                  "div",
                  "",
                  appropriationsHeading,
                  el(
                    "p",
                    "",
                    "Each rectangle is sized to its appropriation. Values are in millions of dollars.",
                  ),
                ),
                actions,
              ),
              el("div", "city-allocation", allocationHost, legend),
              hydrationStatus,
              el(
                "div",
                "city-two",
                el("section", "", el("h3", "", "Department to program"), hierarchyHost),
                el("section", "", el("h3", "", "Share of the fund"), shareHost),
              ),
            ),
            el(
              "section",
              "city-section",
              el(
                "header",
                "city-section-head",
                el(
                  "div",
                  "",
                  revenueHeading,
                  el("p", "", "Annual receipts in millions of dollars."),
                ),
                revenueActions,
              ),
              el(
                "div",
                "city-two city-finance",
                el(
                  "section",
                  "",
                  el("h3", "", "Five-year revenue"),
                  el(
                    "p",
                    "city-revenue-key",
                    el("span", "city-tax-key", "Local taxes"),
                    el("span", "city-grant-key", "Grants and other"),
                  ),
                  revenueHost,
                ),
                el("section", "", el("h3", "", "From FY 2025 to FY 2026"), changeHost),
              ),
            ),
            el(
              "section",
              "city-section",
              el(
                "header",
                "city-section-head",
                el(
                  "div",
                  "",
                  embedsHeading,
                  el(
                    "p",
                    "",
                    "Two views of the revenue data rendered with the axylo-chart custom element.",
                  ),
                ),
              ),
              el(
                "div",
                "city-two city-embeds",
                el(
                  "section",
                  "",
                  el("span", "city-dom", "LIGHT DOM"),
                  el("h3", "", "Local tax revenue"),
                  light,
                ),
                el(
                  "section",
                  "",
                  el("span", "city-dom", "SHADOW DOM"),
                  el("h3", "", "Grants and other revenue"),
                  shadow,
                ),
              ),
            ),
          ),
        );

        // Use the same DOM-free renderer for the preview as on a server. Parsing the package output preserves its SVG namespace.
        const server = renderToString(treemapDriver, allocation, {
          width: 720,
          height: 306,
          includeTable: true,
          idPrefix: "city-budget",
        });
        const parsed = new DOMParser().parseFromString(server.html, "text/html");
        const figure = parsed.querySelector("[data-axylo-ssr]");
        if (figure) allocationHost.append(document.importNode(figure, true));
        const allocationChart = hydrate(allocationHost, treemapDriver, {
          options: allocation,
          features: interactive(),
        });
        cleanup.add(allocationChart);
        void allocationChart.ready.then(
          () => {
            hydrationStatus.textContent = "Interactive treemap ready";
          },
          () => {},
        );
        actions.append(
          tableToggle(allocationChart),
          csvButton("department-appropriations", () => toCsv(allocationChart)),
        );
        cleanup.add(
          icicle(hierarchyHost, { ...allocation, label: "Spending from department to program" }),
        );
        cleanup.add(
          sunburst(shareHost, { ...allocation, label: "Department share of appropriations" }),
        );
        const revenueChart = bar(revenueHost, revenue);
        cleanup.add(revenueChart);
        revenueActions.append(
          tableToggle(revenueChart),
          csvButton("general-fund-revenue", () => toCsv(revenueChart)),
        );
        cleanup.add(
          waterfall(changeHost, {
            label: "Changes in revenue from fiscal year 2025 to fiscal year 2026",
            data: {
              steps: [
                { label: "FY 2025", value: 675, color: "#155e75" },
                { label: "Taxes", value: 24, color: "#41a293" },
                { label: "Other", value: 46, color: "#41a293" },
                { label: "FY 2026", kind: "total", color: "#155e75" },
              ],
            },
            yAxis: { format: amount },
          }),
        );
        return cleanup.run;
      },
    },
  ],
};
export default showcase;
