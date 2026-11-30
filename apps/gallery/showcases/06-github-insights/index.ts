import { area } from "axylo/charts/area";
import { bar } from "axylo/charts/bar";
import { calendar } from "axylo/charts/calendar";
import { line } from "axylo/charts/line";
import { tooltip } from "axylo/features/tooltip";
import { disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";
import "./style.css";

const day = 86_400_000;
const start = Date.UTC(2025, 0, 1);
const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const dates = Array.from({ length: 365 }, (_, i) =>
  new Date(start + i * day).toISOString().slice(0, 10),
);
const contributions = Uint16Array.from(dates, (_, i) => {
  const weekday = (i + 3) % 7;
  const activity = (i * 43 + i * i * 19) % 101;
  if (weekday === 0 || weekday === 6 || (i >= 224 && i < 235) || activity < 19) return 0;
  return Math.round(2 + (activity % 11) * (0.85 + 0.24 * Math.sin(i / 11)) + (i % 52 < 8 ? 5 : 0));
});
const weeks = Float64Array.from({ length: 53 }, (_, i) => i);
const commits = new Uint16Array(weeks.length);
contributions.forEach((value, i) => {
  commits[Math.floor((i + 3) / 7)]! += value;
});
const additions = Float64Array.from(
  commits,
  (count, i) => count * (25 + (i % 11)) + (i % 13 === 4 ? 730 : 0),
);
const deletions = Float64Array.from(
  commits,
  (count, i) => -count * (11 + (i % 9)) - (i % 13 === 5 ? 410 : 0),
);
const stars = Float64Array.from(
  weeks,
  (_, i) =>
    612 + i * 9 + Math.max(0, i - 16) * 8 + Math.max(0, i - 39) * 19 + Math.floor(i / 4) * 6,
);
const weekOf = (value: number) => shortDate.format(start + (Math.round(value) * 7 - 3) * day);
const total = contributions.reduce((sum, value) => sum + value, 0);

function panel(id: string, title: string, detail: string, className = "") {
  const titleNode = el("h2", "", title);
  titleNode.id = `repo-${id}-heading`;
  const actions = el("div", "repo-actions");
  const host = el("div", "repo-plot");
  host.id = `repo-${id}-plot`;
  const root = el(
    "section",
    `repo-panel ${className}`,
    el("header", "repo-panel-head", el("div", "", titleNode, el("p", "", detail)), actions),
    host,
  );
  root.setAttribute("aria-labelledby", titleNode.id);
  return { root, actions, host };
}

function legend(className: string, text: string) {
  return el("span", `repo-key ${className}`, text);
}

const showcase: ShowcaseDefinition = {
  id: "06",
  title: "GitHub — Contributions & Repo Insights",
  lede: "Follow a year of repository activity, code changes, and stars.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Contributions & Repo Insights",
      render({ root }) {
        root.classList.add("sc-06");
        const life = disposer();
        const chart = panel(
          "calendar",
          `${fmt.int.format(total)} contributions in 2025`,
          "Daily commits to the default branch",
          "repo-calendar",
        );
        const activity = panel("commits", "Weekly commit activity", "Commits merged into main");
        const changes = panel("changes", "Code additions and deletions", "Lines changed per week");
        const growth = panel("stars", "Star growth", "Cumulative repository stars", "repo-stars");
        const ranks = [39, 28, 19, 14] as const;
        const people = ["rivers", "mira-dev", "kenji", "patchbot"];
        let remaining = total;
        const contributorRows = people.map((name, i) => {
          const count = i === people.length - 1 ? remaining : Math.round((total * ranks[i]!) / 100);
          remaining -= count;
          return el(
            "li",
            "",
            el("span", `repo-avatar avatar-${i}`, name.slice(0, 1).toUpperCase()),
            el("span", "repo-person", name),
            el("strong", "", fmt.int.format(count)),
          );
        });
        const contributors = el(
          "section",
          "repo-contributors",
          el("h2", "", "Contributors"),
          el("p", "", "Commits by author · 2025"),
          el("ol", "", ...contributorRows),
        );
        const scale = el(
          "div",
          "repo-scale",
          el("span", "", "Less"),
          ...Array.from({ length: 5 }, (_, i) => el("span", `repo-swatch swatch-${i}`)),
          el("span", "", "More"),
        );
        scale.setAttribute("role", "img");
        scale.setAttribute("aria-label", "Contribution intensity, from fewer to more commits");
        chart.root.append(scale);
        changes.actions.append(
          legend("repo-added", "＋ Additions"),
          legend("repo-removed", "− Deletions"),
        );
        growth.actions.append(
          el("strong", "repo-star-value", fmt.int.format(stars[stars.length - 1]!)),
        );

        const tabs = el("nav", "repo-tabs");
        tabs.setAttribute("aria-label", "Repository insights");
        const heading = el("h1", "", "Repository pulse");
        const upper = el("div", "repo-upper", chart.root, contributors);
        const lower = el("div", "repo-lower", activity.root, changes.root, growth.root);
        const dashboard = el("div", "repo-dashboard", upper, lower);
        dashboard.id = "repo-insights-dashboard";
        const views = [
          {
            name: "Pulse",
            heading: "Repository pulse",
            panels: [chart.root, contributors, activity.root, changes.root, growth.root],
          },
          {
            name: "Contributors",
            heading: "Contributor activity",
            panels: [chart.root, contributors],
          },
          { name: "Commits", heading: "Commit activity", panels: [activity.root, changes.root] },
        ];
        const buttons = views.map((view) => {
          const button = el("button", "", view.name);
          button.type = "button";
          button.setAttribute("aria-controls", dashboard.id);
          button.addEventListener("click", () => select(view));
          return button;
        });
        const select = (view: (typeof views)[number]) => {
          heading.textContent = view.heading;
          buttons.forEach((button, index) =>
            button.setAttribute("aria-pressed", String(views[index] === view)),
          );
          for (const section of views[0]!.panels) section.hidden = !view.panels.includes(section);
          upper.hidden = !view.panels.includes(chart.root);
          lower.hidden = !view.panels.includes(activity.root);
        };
        tabs.append(...buttons);
        select(views[0]!);

        root.append(
          el(
            "header",
            "repo-header",
            el(
              "div",
              "repo-context",
              el("strong", "repo-brand", "GitHub"),
              el("span", "repo-path", "northstar / ", el("strong", "", "atlas")),
              el("span", "repo-visibility", "Public"),
            ),
            tabs,
          ),
          el(
            "div",
            "repo-content",
            el(
              "div",
              "repo-intro",
              el(
                "div",
                "",
                heading,
                el("p", "", "Activity and community growth on the default branch"),
              ),
              el(
                "div",
                "repo-period",
                el("span", "repo-branch", "main"),
                el("time", "", "Jan 1 – Dec 31, 2025"),
              ),
            ),
            dashboard,
          ),
        );

        const calendarChart = calendar(
          chart.host,
          {
            label: "Daily repository contributions in 2025",
            data: { dates, values: contributions },
            colorRange: [0, 16],
          },
          { features: [tooltip()] },
        );
        life.add(calendarChart);
        const table = el("button", "repo-table", "Show table");
        table.type = "button";
        table.setAttribute("aria-controls", chart.host.id);
        const syncTable = () => {
          const open = chart.host.querySelector(".axylo-table") !== null;
          table.setAttribute("aria-expanded", String(open));
          table.textContent = open ? "Hide table" : "Show table";
        };
        table.addEventListener("click", () => {
          if (table.getAttribute("aria-expanded") === "true") {
            calendarChart.closeTable();
            table.focus();
          } else {
            calendarChart.openTable();
          }
        });
        chart.actions.append(table);
        syncTable();
        const observer = new MutationObserver(syncTable);
        const stage = chart.host.querySelector(".axylo-stage");
        if (stage) observer.observe(stage, { childList: true });
        life.add(() => observer.disconnect());

        life.add(
          bar(
            activity.host,
            {
              label: "Commits per week",
              data: { x: weeks, series: [{ name: "Commits", values: commits }] },
              xAxis: { format: weekOf },
            },
            { features: [tooltip()] },
          ),
        );
        life.add(
          area(
            changes.host,
            {
              label: "Additions and deletions per week",
              stacked: true,
              xAxis: { format: weekOf },
              data: {
                x: weeks,
                series: [
                  { name: "Additions", values: additions },
                  { name: "Deletions", values: deletions },
                ],
              },
            },
            { features: [tooltip()] },
          ),
        );
        life.add(
          line(
            growth.host,
            {
              label: "Cumulative stars by week",
              data: { x: weeks, series: [{ name: "Stars", values: stars }] },
              xFormat: weekOf,
              yDomain: [500, 1600],
            },
            { features: [tooltip()] },
          ),
        );
        return () => life.run();
      },
    },
  ],
};
export default showcase;
