import './style.css';
import { bar } from 'axylo/charts/bar';
import { cartesian } from 'axylo/charts/cartesian';
import { line } from 'axylo/charts/line';
import { polarBar } from 'axylo/charts/polar-bar';
import { crosshair } from 'axylo/features/crosshair';
import { tooltip } from 'axylo/features/tooltip';
import {
  disposer,
  el,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const cities = {
  paris: {
    name: "Paris",
    dept: "Île-de-France · 75",
    condition: "Éclaircies",
    dawn: "08:16",
    dusk: "18:53",
    wind: "Ouest",
    temperatures: [14, 16, 18, 19, 18, 16, 15, 13, 12],
    feels: [12, 14, 17, 18, 16, 14, 13, 11, 10],
    rain: [0, 0, 0.1, 0.3, 1.4, 0.8, 0.2, 0, 0],
    winds: [8, 5, 6, 9, 12, 19, 25, 16],
  },
  lyon: {
    name: "Lyon",
    dept: "Auvergne-Rhône-Alpes · 69",
    condition: "Nuageux",
    dawn: "08:01",
    dusk: "18:49",
    wind: "Sud",
    temperatures: [12, 13, 15, 16, 17, 16, 14, 13, 12],
    feels: [10, 12, 14, 15, 16, 15, 13, 12, 10],
    rain: [0.2, 0.4, 0.3, 0, 0, 0, 0, 0.1, 0.2],
    winds: [9, 7, 5, 12, 21, 17, 10, 8],
  },
  marseille: {
    name: "Marseille",
    dept: "Provence-Alpes-Côte d’Azur · 13",
    condition: "Ensoleillé",
    dawn: "07:54",
    dusk: "18:49",
    wind: "Nord-ouest",
    temperatures: [17, 18, 20, 22, 23, 21, 19, 18, 16],
    feels: [15, 17, 19, 21, 22, 20, 17, 16, 14],
    rain: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    winds: [17, 10, 5, 4, 7, 11, 20, 33],
  },
} as const;

const hours = new Float64Array([8, 10, 12, 14, 16, 18, 20, 22, 24]);
const hour = (value: number) => `${String(value % 24).padStart(2, "0")} h`;
const degrees = (value: number) => `${value} °C`;
const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const blue = "var(--axylo-series-1)";
const teal = "var(--axylo-series-2)";

function render(ctx: PageContext) {
  ctx.root.classList.add("sc-17");
  const clean = disposer();
  const requested = ctx.filter.city;
  const key = requested === "lyon" || requested === "marseille" ? requested : "paris";
  const city = cities[key];
  const switcher = el("div", "cities g-filters");
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", "Choisir une ville");
  for (const id of ["paris", "lyon", "marseille"] as const) {
    const button = el("button", "g-seg-btn", cities[id].name);
    button.type = "button";
    button.dataset.value = id;
    button.setAttribute("aria-pressed", String(id === key));
    button.addEventListener("click", () => {
      if (id !== key) ctx.setFilter("city", id === "paris" ? null : id);
    });
    switcher.append(button);
  }

  const page = el("div", "weather-page");
  page.lang = "fr";
  const tempHost = el("div", "temp-chart g-chart");
  const rainHost = el("div", "rain-chart g-chart");
  const feelsHost = el("div", "feels-chart g-chart");
  const windHost = el("div", "wind-chart g-chart");
  const weatherIcon = el("span", `sky-icon sky-${key}`);
  weatherIcon.setAttribute("aria-hidden", "true");
  const high = Math.max(...city.temperatures);
  const low = Math.min(...city.temperatures);
  const rainTotal = city.rain.reduce<number>((sum, value) => sum + value, 0);
  page.append(
    el(
      "header",
      "weather-brand",
      el("strong", "", "Météo France"),
      el("span", "", "Prévisions locales"),
    ),
    el(
      "section",
      "sky",
      el(
        "div",
        "sky-inner",
        el(
          "div",
          "sky-top",
          el("div", "", el("p", "region", city.dept), el("h1", "", `Météo ${city.name}`)),
          switcher,
        ),
        el(
          "div",
          "conditions",
          el(
            "div",
            "current",
            weatherIcon,
            el(
              "div",
              "",
              el("p", "current-temp", `${city.temperatures[0]}°`),
              el("p", "condition", city.condition),
            ),
          ),
          el(
            "dl",
            "facts",
            el("div", "", el("dt", "", "Max. / Min."), el("dd", "", `${high}° / ${low}°`)),
            el(
              "div",
              "",
              el("dt", "", "Lever / Coucher"),
              el("dd", "", `${city.dawn} / ${city.dusk}`),
            ),
            el("div", "", el("dt", "", "Vent dominant"), el("dd", "", city.wind)),
          ),
        ),
      ),
    ),
    el(
      "div",
      "forecast",
      el(
        "header",
        "forecast-heading",
        el("h2", "", "Votre météo heure par heure"),
        el("p", "", "Dimanche 18 octobre · heure locale"),
      ),
      el(
        "div",
        "forecast-layout",
        el(
          "div",
          "forecast-track",
          el("section", "forecast-panel", el("h3", "", "Température et ressenti"), tempHost),
          el(
            "section",
            "forecast-panel",
            el("h3", "", "Précipitations"),
            el("p", "", `${number.format(rainTotal)} mm cumulés`),
            rainHost,
          ),
        ),
        el(
          "aside",
          "forecast-side",
          el(
            "section",
            "forecast-panel",
            el("h3", "", "Rose des vents"),
            el("p", "", `${city.wind} · jusqu’à ${Math.max(...city.winds)} km/h`),
            windHost,
          ),
          el("section", "forecast-panel", el("h3", "", "Température ressentie"), feelsHost),
        ),
      ),
    ),
  );
  ctx.root.append(page);

  clean.add(
    cartesian(
      tempHost,
      {
        label: "Température et ressenti par heure",
        xAxis: { format: hour },
        yAxis: { format: degrees },
        yDomain: [8, 26],
        layers: [
          {
            kind: "band",
            name: "Écart de ressenti",
            x: hours,
            low: city.feels,
            high: city.temperatures,
            color: teal,
          },
          { kind: "line", name: "Température", x: hours, y: city.temperatures, color: blue },
        ],
      },
      { features: [tooltip(), crosshair({ snap: true })] },
    ),
  );
  clean.add(
    bar(
      rainHost,
      {
        label: "Précipitations par tranche de deux heures",
        categories: Array.from(hours, hour),
        yDomain: [0, 2],
        yAxis: { format: (v) => `${number.format(v)} mm` },
        series: [{ name: "Précipitations", values: city.rain, color: blue }],
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    line(
      feelsHost,
      {
        label: "Température ressentie par heure",
        data: { x: hours, series: [{ name: "Ressenti", values: city.feels, color: teal }] },
        xFormat: hour,
        yFormat: degrees,
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    polarBar(
      windHost,
      {
        label: "Vitesse du vent par direction, en kilomètres par heure",
        categories: ["N", "NE", "E", "SE", "S", "SO", "O", "NO"],
        mode: "rose",
        scale: "radius",
        startAngle: -Math.PI / 8,
        locale: "fr-FR",
        series: [{ name: "Vent (km/h)", values: city.winds, color: blue }],
      },
      { features: [tooltip()] },
    ),
  );
  return clean.run;
}

const showcase: ShowcaseDefinition = {
  id: "17",
  title: "Météo-France — Forecast & Precipitation",
  lede: "Explorez les prévisions locales pour Paris, Lyon et Marseille.",
  pages: [
    {
      id: "overview",
      title: "Prévisions",
      summary: "Température, pluie et vent",
      render: (ctx) => remountOnFilter(ctx, render),
    },
  ],
};
export default showcase;
