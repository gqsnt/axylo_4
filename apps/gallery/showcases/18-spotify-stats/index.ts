import './style.css';
import { bar } from 'axylo/charts/bar';
import { line } from 'axylo/charts/line';
import { radar } from 'axylo/charts/radar';
import { treemap } from 'axylo/charts/treemap';
import { legend } from 'axylo/features/chrome';
import { tooltip } from 'axylo/features/tooltip';
import {
  disposer,
  el,
  fmt,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const listening = {
  recent: {
    label: "4 Weeks",
    dates: "Sep 21 – Oct 18",
    timeline: ["Sep 21", "Sep 28", "Oct 5", "Oct 12"],
    hours: [4.1, 5.2, 4.7, 7.3],
    artists: [244, 191, 176, 138, 106],
    genres: [36, 24, 19, 13, 8],
    dna: [76, 80, 57, 34, 24, 68],
  },
  half: {
    label: "6 Months",
    dates: "May – Oct",
    timeline: ["May", "Jun", "Jul", "Aug", "Sep", "Oct"],
    hours: [23, 28, 24, 34, 27, 21.3],
    artists: [1424, 1085, 958, 875, 724],
    genres: [32, 27, 17, 15, 9],
    dna: [72, 76, 61, 43, 26, 63],
  },
  all: {
    label: "All Time",
    dates: "Nov 2025 – Oct 2026",
    timeline: ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"],
    hours: [18, 19, 24, 21, 22, 24, 23, 28, 24, 34, 27, 21.3],
    artists: [2735, 2310, 1925, 1832, 1575],
    genres: [29, 23, 21, 16, 11],
    dna: [67, 74, 64, 46, 31, 59],
  },
} as const;

const artistNames = ["Khruangbin", "Little Simz", "SZA", "The Internet", "Floating Points"];
const genreNames = ["Indie soul", "Alternative R&B", "Hip-hop", "Electronic", "Jazz"];
const features = [
  "Danceability",
  "Energy",
  "Valence",
  "Acousticness",
  "Speechiness",
  "Instrumental",
];
const green = "var(--axylo-series-1)";
const blue = "var(--axylo-series-3)";

function render(ctx: PageContext) {
  ctx.root.classList.add("sc-18");
  const clean = disposer();
  const requested = ctx.filter.range;
  const key = requested === "half" || requested === "all" ? requested : "recent";
  const data = listening[key];
  const pills = el("div", "ranges g-filters");
  pills.setAttribute("role", "group");
  pills.setAttribute("aria-label", "Listening time range");
  for (const id of ["recent", "half", "all"] as const) {
    const button = el("button", "g-seg-btn", listening[id].label);
    button.type = "button";
    button.dataset.value = id;
    button.setAttribute("aria-pressed", String(key === id));
    button.addEventListener("click", () => {
      if (id !== key) ctx.setFilter("range", id === "recent" ? null : id);
    });
    pills.append(button);
  }

  const vinyl = el("div", "vinyl-art", el("span", "vinyl-disc"), el("span", "vinyl-sleeve"));
  vinyl.setAttribute("aria-hidden", "true");
  const logo = el("span", "brand-disc", "≋");
  logo.setAttribute("aria-hidden", "true");
  const totalMinutes = Math.round(data.hours.reduce<number>((sum, value) => sum + value, 0) * 60);
  const genreKey = el(
    "ul",
    "genre-key",
    ...genreNames.map((name, i) =>
      el(
        "li",
        "",
        el("span", `dot genre-${i}`),
        el("span", "", name),
        el("strong", "", `${data.genres[i]}%`),
      ),
    ),
  );
  const audioHost = el("div", "dna-chart g-chart");
  const artistHost = el("div", "artist-chart g-chart");
  const genreHost = el("div", "genre-chart g-chart");
  const timeHost = el("div", "time-chart g-chart");

  ctx.root.append(
    el(
      "header",
      "spotify-nav",
      el("span", "spotify-brand", logo, "Spotify"),
      el("span", "profile", "Alex Morgan"),
    ),
    el(
      "div",
      "listening-hero",
      el(
        "div",
        "hero-inner",
        vinyl,
        el(
          "div",
          "",
          el("p", "dates", data.dates),
          el("h1", "", "Your listening stats"),
          el("p", "total", el("strong", "", fmt.int.format(totalMinutes)), " minutes streamed"),
        ),
      ),
    ),
    el(
      "div",
      "listening-main",
      pills,
      el(
        "div",
        "listening-layout",
        el(
          "section",
          "artists",
          el("h2", "", "Top artists"),
          el("p", "muted", "Ranked by minutes streamed"),
          artistHost,
        ),
        el(
          "section",
          "audio",
          el("h2", "", "Audio DNA"),
          el("p", "muted", "Average track features on a 0–100 scale"),
          audioHost,
        ),
        el(
          "section",
          "timeline",
          el("h2", "", key === "recent" ? "Weekly listening hours" : "Monthly listening hours"),
          timeHost,
        ),
        el(
          "section",
          "genres",
          el("h2", "", "Genre breakdown"),
          el("p", "muted", "Share of listening time"),
          genreHost,
          genreKey,
        ),
      ),
    ),
  );

  clean.add(
    bar(
      artistHost,
      {
        label: "Top artists by minutes streamed",
        orientation: "horizontal",
        categories: artistNames,
        yAxis: { format: (v) => fmt.int.format(v), label: "Minutes" },
        series: [{ name: "Minutes streamed", values: data.artists, color: green }],
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    radar(
      audioHost,
      {
        label: "Average audio features",
        axes: features.map((name) => ({ name, max: 100 })),
        levels: 4,
        series: [
          { name: "Your tracks", values: data.dna, color: green, fillOpacity: 0.26 },
          {
            name: "Reference mix",
            values: new Float64Array([62, 68, 51, 49, 34, 42]),
            color: blue,
            fillOpacity: 0,
          },
        ],
      },
      { features: [tooltip(), legend()] },
    ),
  );
  clean.add(
    treemap(
      genreHost,
      {
        label: "Share of listening time by genre",
        data: [
          { id: "genres", label: "Genres" },
          ...genreNames.map((label, i) => ({
            id: label,
            parent: "genres",
            label,
            value: data.genres[i],
          })),
        ],
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    line(
      timeHost,
      {
        label: key === "recent" ? "Weekly listening hours" : "Monthly listening hours",
        data: {
          x: Uint8Array.from(data.hours, (_, i) => i),
          series: [{ name: "Hours streamed", values: data.hours, color: green }],
        },
        xFormat: (value) => data.timeline[Math.round(value)] ?? "",
        xAxis: { ticks: () => Array.from(data.hours, (_, i) => i) },
        yFormat: (value) => `${fmt.num.format(value)} h`,
      },
      { features: [tooltip()] },
    ),
  );
  return clean.run;
}

const showcase: ShowcaseDefinition = {
  id: "18",
  title: "Spotify — Listening Stats & Audio DNA",
  lede: "Explore your listening history, favorite artists, genre mix and audio features.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Listening Stats & Audio DNA",
      render: (ctx) => remountOnFilter(ctx, render),
    },
  ],
};
export default showcase;
