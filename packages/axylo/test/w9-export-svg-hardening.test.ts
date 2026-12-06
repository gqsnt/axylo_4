// axylo/export standalone SVG: ids scoped per export, a backdrop for a surface that is not white, and the
// inherited text and marker properties a file loses when it leaves the page. Runs on a small fake DOM that
// models what the export reads: attributes, the cascade for inherited properties, and var()/light-dark().
import { afterEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { mount } from "../src/shell/index";
import type { ChartDriver, ShellChartBase } from "../src/shell/contracts";
import { exportPng, exportSvg, toSvgString, type SvgOptions } from "../src/export";
import { internalsOf } from "../src/shell/runtime";
import { DARK } from "../src/theme/palette";

type Css = Record<string, string>;
// CSS initial values of the inherited (and one non-inherited) properties the export writes only when they differ.
const INITIAL: Css = {
  direction: "ltr",
  "unicode-bidi": "normal",
  "font-variant-numeric": "normal",
  "marker-start": "none",
  "marker-mid": "none",
  "marker-end": "none",
};
const INHERITS = (name: string): boolean =>
  name.startsWith("--") || (name in INITIAL && name !== "unicode-bidi");
const TRANSPARENT = "rgba(0, 0, 0, 0)";
const rgb = (hex: string): string =>
  `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

class Node {
  children: Node[] = [];
  parentNode: Node | null = null;
  attrs = new Map<string, string>();
  css: Css = {};
  listeners = new Map<string, Set<unknown>>();
  own = "";
  className = "";
  id = "";
  type = "";
  disabled = false;
  clientWidth = 400;
  clientHeight = 300;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: Doc,
  ) {}
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): Node | null {
    return this.parentNode;
  }
  get textContent(): string {
    return this.own + this.children.map((c) => c.textContent).join("");
  }
  set textContent(v: string | null) {
    this.own = v ?? "";
    this.children = [];
  }
  get attributes(): { name: string; value: string }[] {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  get firstElementChild(): Node | null {
    return this.children[0] ?? null;
  }
  get nextElementSibling(): Node | null {
    const all = this.parentNode?.children ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  append(...nodes: Node[]): void {
    for (const n of nodes) {
      n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  insertBefore(node: Node, before: Node | null): void {
    node.remove();
    node.parentNode = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
  }
  replaceChildren(...nodes: Node[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode)
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  addEventListener(t: string, l: unknown): void {
    let s = this.listeners.get(t);
    if (!s) this.listeners.set(t, (s = new Set()));
    s.add(l);
  }
  removeEventListener(t: string, l: unknown): void {
    this.listeners.get(t)?.delete(l);
  }
  focus(): void {}
  getBoundingClientRect(): { width: number; height: number } {
    return { width: 400, height: 300 };
  }
  all(): Node[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  querySelectorAll(selector: string): Node[] {
    const attr = /^\[([\w-]+)\]$/.exec(selector)?.[1];
    return this.all().filter((n) => selector === "*" || (attr !== undefined && n.attrs.has(attr)));
  }
  cloneNode(): Node {
    const copy = new Node(this.tagName, this.ownerDocument);
    copy.attrs = new Map(this.attrs);
    copy.own = this.own;
    for (const c of this.children) {
      const k = c.cloneNode();
      k.parentNode = copy;
      copy.children.push(k);
    }
    return copy;
  }
  /** The cascade for the properties the export reads: own declaration, then inheritance, then the initial value. */
  computed(name: string): string {
    if (name === "background-color") {
      const declared = /background-color:(.*)$/.exec(this.attrs.get("style") ?? "")?.[1];
      if (declared === undefined) return TRANSPARENT;
      // var(--a,var(--b,...)): the first custom property with a value wins; none leaves the declaration invalid.
      let value = "";
      for (const [, token] of declared.matchAll(/var\((--[\w-]+)/g))
        if (!value) value = this.computed(token!);
      const pair = /^light-dark\((#[0-9a-f]{6}),(#[0-9a-f]{6})\)$/.exec(value);
      if (pair) value = this.ownerDocument.dark ? pair[2]! : pair[1]!;
      return /^#[0-9a-f]{6}$/.test(value) ? rgb(value) : TRANSPARENT;
    }
    const own = this.css[name];
    if (own !== undefined) return own;
    if (INHERITS(name))
      return this.parentNode
        ? this.parentNode.computed(name)
        : (this.ownerDocument.page[name] ?? INITIAL[name] ?? "");
    return INITIAL[name] ?? "";
  }
}

const escape = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const xml = (n: Node): string =>
  `<${n.tagName}${[...n.attrs].map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}>${escape(n.own)}${n.children.map(xml).join("")}</${n.tagName}>`;

class Doc {
  activeElement: Node | null = null;
  documentElement: Node;
  URL = "https://app.test/report?q=1#top";
  /** Declarations on the page root that reach the chart by inheritance (`<html dir="rtl">`, the stylesheet's tokens). */
  page: Css = {};
  dark = false;
  /** The clone as it was handed to the serializer. */
  copy: Node | null = null;
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new Node("html", this);
    const doc = this;
    this.defaultView = {
      getComputedStyle: (n: Node) => ({ getPropertyValue: (name: string) => n.computed(name) }),
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      XMLSerializer: class {
        serializeToString(n: Node) {
          doc.copy = n;
          return xml(n);
        }
      },
    };
  }
  createElement(tag: string): Node {
    return new Node(tag, this);
  }
  createElementNS(_ns: string, tag: string): Node {
    return new Node(tag, this);
  }
}

const driver: ChartDriver<null, null, number> = {
  kind: "w9",
  prepare: () => ({ ok: true, state: null, dirty: 1 }),
  measureAndRender: () => {},
  summary: () => "",
  readPoint: () => null,
  navigate: (_s, i) => i,
  table: (_s, page, size) => ({ columns: [], rows: [], page, pageSize: size, total: 0 }),
};

type Spec = [tag: string, attrs?: Css, children?: Spec[], css?: Css, text?: string];
const build = (doc: Doc, [tag, attrs = {}, children = [], css = {}, text = ""]: Spec): Node => {
  const n = new Node(tag, doc);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.css = css;
  n.own = text;
  n.append(...children.map((c) => build(doc, c)));
  return n;
};

interface Stage {
  doc: Doc;
  host: HTMLElement;
  chart: ShellChartBase<null, number>;
  svg: Node;
  destroy(): void;
}
/** A mounted chart whose stage holds exactly `content`, as a driver would have drawn it. */
const stage = (
  content: Spec[],
  setup: (doc: Doc) => void = () => {},
  mounter: typeof mount = mount,
  internals: typeof internalsOf = internalsOf,
): Stage => {
  const doc = new Doc();
  setup(doc);
  const host = doc.createElement("div") as unknown as HTMLElement;
  const chart = mounter(host, driver, { options: null });
  const svg = internals(chart)!.svg as unknown as Node;
  svg.replaceChildren(...content.map((c) => build(doc, c)));
  for (const name of [...svg.attrs.keys()])
    if (name.startsWith("aria-") || name === "id") svg.removeAttribute(name);
  return { doc, host, chart, svg, destroy: () => chart.destroy() };
};

// What the drivers write today: module-counter ids that restart at 1 in every tab.
const CHART: Spec[] = [
  ["title", { id: "axylo-title-1" }, [], {}, "Revenue"],
  [
    "defs",
    {},
    [
      ["clipPath", { id: "axylo-clip-1" }, [["rect", { width: "300", height: "200" }]]],
      ["linearGradient", { id: "axylo-area-fade-1" }, [["stop", { offset: "0" }]]],
      ["marker", { id: "axylo-scatter-marker-1" }, [["circle", { r: "2" }]]],
      ["path", { id: "axylo-ic-1-0", d: "M0 0h4" }],
    ],
  ],
  [
    "g",
    { "clip-path": "url(#axylo-clip-1)", "aria-labelledby": "axylo-title-1 page-heading" },
    [
      [
        "path",
        {
          d: "M0 0L9 9",
          fill: "url(#axylo-area-fade-1)",
          "marker-end": "url('#axylo-scatter-marker-1')",
          stroke: "url(#page-gradient)",
        },
      ],
      ["use", { href: "#axylo-ic-1-0" }],
      ["use", { "xlink:href": "#axylo-ic-1-0", style: 'mask:url("#axylo-clip-1")' }],
      ["a", { href: "https://example.test/#axylo-clip-1" }],
    ],
  ],
];

const idsOf = (text: string): string[] => [...text.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]!);
const refsOf = (text: string): string[] => [
  ...[...text.matchAll(/url\((?:&quot;|')?#([^)'&]+)(?:&quot;|')?\)/g)].map((m) => m[1]!),
  ...[...text.matchAll(/\s(?:xlink:)?href="#([^"]+)"/g)].map((m) => m[1]!),
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("axylo/export fragment ids", () => {
  it("renames every id and repoints url(), href, xlink:href and ARIA id lists inside the file", () => {
    const s = stage(CHART);
    const text = toSvgString(s.chart);
    const ids = idsOf(text);
    expect(ids.length).toBe(5);
    expect(new Set(ids).size).toBe(5);
    for (const id of ids) expect(id).toMatch(/^ax-e-/);
    for (const raw of [
      "axylo-clip-1",
      "axylo-area-fade-1",
      "axylo-scatter-marker-1",
      "axylo-ic-1-0",
      "axylo-title-1",
    ]) {
      expect(text).not.toContain(`id="${raw}"`);
      expect(text).not.toContain(`#${raw})`);
      expect(text).not.toContain(`"#${raw}"`);
    }
    const copy = s.doc.copy!;
    const id = (raw: string): string =>
      copy.all()[s.svg.all().findIndex((n) => n.attrs.get("id") === raw)]!.attrs.get("id")!;
    const [group] = copy.children.filter((n) => n.tagName === "g");
    const [path, use, xuse, link] = group!.children;
    expect(group!.attrs.get("clip-path")).toBe(`url(#${id("axylo-clip-1")})`);
    expect(path!.attrs.get("fill")).toBe(`url(#${id("axylo-area-fade-1")})`);
    expect(path!.attrs.get("marker-end")).toBe(`url(#${id("axylo-scatter-marker-1")})`);
    expect(use!.attrs.get("href")).toBe(`#${id("axylo-ic-1-0")}`);
    expect(xuse!.attrs.get("xlink:href")).toBe(`#${id("axylo-ic-1-0")}`);
    expect(xuse!.attrs.get("style")).toBe(`mask:url(#${id("axylo-clip-1")})`);
    // A reference out of the file (a page gradient, a page heading, a link) is not this export's to rename.
    expect(path!.attrs.get("stroke")).toBe("url(#page-gradient)");
    expect(group!.attrs.get("aria-labelledby")).toBe(`${id("axylo-title-1")} page-heading`);
    expect(link!.attrs.get("href")).toBe("https://example.test/#axylo-clip-1");
    // Every reference the file makes to one of its own ids lands on an id it holds.
    for (const ref of refsOf(text).filter((r) => r !== "page-gradient")) expect(ids).toContain(ref);
    // The live chart keeps its ids.
    expect(
      s.svg
        .all()
        .map((n) => n.attrs.get("id"))
        .filter(Boolean),
    ).toEqual([
      "axylo-title-1",
      "axylo-clip-1",
      "axylo-area-fade-1",
      "axylo-scatter-marker-1",
      "axylo-ic-1-0",
    ]);
    s.destroy();
  });

  it("a computed url() absolutised against the page ends on the renamed local fragment", () => {
    const s = stage([
      [
        "defs",
        {},
        [
          ["clipPath", { id: "axylo-clip-1" }],
          ["marker", { id: "axylo-scatter-marker-1" }],
        ],
      ],
      [
        "path",
        { d: "M0 0" },
        [],
        {
          "clip-path": 'url("https://app.test/report?q=1#axylo-clip-1")',
          "marker-start": 'url("https://app.test/report?q=1#axylo-scatter-marker-1")',
          "marker-mid": 'url("https://app.test/report?q=1#axylo-scatter-marker-1")',
        },
      ],
    ]);
    toSvgString(s.chart);
    const [defs, path] = s.doc.copy!.children;
    const [clip, marker] = defs!.children.map((n) => n.attrs.get("id")!);
    expect(path!.attrs.get("clip-path")).toBe(`url(#${clip})`);
    expect(path!.attrs.get("marker-start")).toBe(`url(#${marker})`);
    expect(path!.attrs.get("marker-mid")).toBe(`url(#${marker})`);
    s.destroy();
  });

  it("two charts with identical markup share no id, even when the session token is the same", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const a = stage(CHART),
      b = stage(CHART);
    const first = idsOf(toSvgString(a.chart)),
      second = idsOf(toSvgString(b.chart));
    expect(first.length).toBe(5);
    expect(second.length).toBe(5);
    expect(first.filter((id) => second.includes(id))).toEqual([]);
    a.destroy();
    b.destroy();
  });

  it("exports from two freshly loaded copies of the library (two tabs) share no id", async () => {
    const load = async () => {
      vi.resetModules();
      const shell = await import("../src/shell/index");
      const runtime = await import("../src/shell/runtime");
      const lib = await import("../src/export");
      const s = stage(CHART, undefined, shell.mount, runtime.internalsOf);
      try {
        return lib.toSvgString(s.chart);
      } finally {
        s.destroy();
      }
    };
    const first = await load(),
      second = await load();
    // Both tabs drew the same chart with the same module counters.
    expect(idsOf(first).length).toBe(5);
    expect(idsOf(first).filter((id) => idsOf(second).includes(id))).toEqual([]);
    for (const text of [first, second])
      for (const ref of refsOf(text).filter((r) => r !== "page-gradient"))
        expect(idsOf(text)).toContain(ref);
  });

  it("an unchanged chart exports the same bytes again; once it changes, the two files share no id", () => {
    const s = stage(CHART);
    const before = toSvgString(s.chart);
    expect(toSvgString(s.chart)).toBe(before);
    expect(toSvgString(s.host)).toBe(before);
    s.svg
      .all()
      .find((n) => n.tagName === "rect")!
      .setAttribute("width", "120");
    const after = toSvgString(s.chart);
    expect(idsOf(after).length).toBe(5);
    expect(idsOf(after).filter((id) => idsOf(before).includes(id))).toEqual([]);
    s.destroy();
  });

  it("for any ids and references: ids stay distinct per element, known references follow, unknown ones stay", () => {
    const name = fc.stringMatching(/^[A-Za-z_][\w.:-]{0,10}$/);
    const kinds = [
      "fill",
      "clip-path",
      "mask",
      "href",
      "xlink:href",
      "aria-describedby",
      "style",
    ] as const;
    const refs = fc.array(
      fc.record({
        kind: fc.constantFrom(...kinds),
        to: fc.nat(40),
        quote: fc.constantFrom("", '"', "'"),
      }),
      { maxLength: 12 },
    );
    fc.assert(
      fc.property(
        fc.uniqueArray(name, { minLength: 1, maxLength: 8 }),
        fc.uniqueArray(name, { maxLength: 4 }),
        refs,
        refs,
        (ids, others, left, right) => {
          const outside = others.filter((o) => !ids.includes(o));
          const targets = [...ids, ...outside];
          const write = (kind: string, id: string, q: string): string =>
            kind === "href" || kind === "xlink:href"
              ? `#${id}`
              : kind === "aria-describedby"
                ? `${id} ${id}`
                : kind === "style"
                  ? `filter:url(${q}#${id}${q});x:1`
                  : `url(${q}#${id}${q})`;
          const content = (uses: typeof left): Spec[] => [
            ["defs", {}, ids.map((id): Spec => ["g", { id }])],
            ...uses.map(({ kind, to, quote }): Spec => [
              "path",
              { [kind]: write(kind, targets[to % targets.length]!, quote) },
            ]),
          ];
          const check = (uses: typeof left): string[] => {
            const s = stage(content(uses));
            const text = toSvgString(s.chart);
            const copy = s.doc.copy!;
            const fresh = copy.children[0]!.children.map((n) => n.attrs.get("id")!);
            expect(new Set(fresh).size).toBe(ids.length);
            expect(idsOf(text).length).toBe(ids.length);
            uses.forEach(({ kind, to, quote }, i) => {
              const target = targets[to % targets.length]!;
              const at = ids.indexOf(target);
              const got = copy.children[i + 1]!.attrs.get(kind);
              // A known reference is rewritten (quotes are not needed around a fragment); an unknown one is verbatim.
              expect(got).toBe(at < 0 ? write(kind, target, quote) : write(kind, fresh[at]!, ""));
            });
            s.destroy();
            return fresh;
          };
          const a = check(left),
            b = check(right);
          expect(a.filter((id) => b.includes(id))).toEqual([]);
          // No renamed id is one the input (or a reference out of the file) already used.
          expect([...a, ...b].filter((id) => targets.includes(id))).toEqual([]);
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("axylo/export backdrop", () => {
  // The stylesheet's default surface: light-dark(light, dark), picked by the chart's used colour scheme.
  const sheet = (doc: Doc): void => {
    doc.page["--axylo-default-background"] = `light-dark(#ffffff,${DARK.background})`;
  };
  const dark = (doc: Doc): void => {
    sheet(doc);
    doc.dark = true;
  };
  const MARKS: Spec[] = [
    ["title", {}, [], {}, "Revenue"],
    ["desc", {}, [], {}, "By region"],
    ["defs", {}, [["clipPath", { id: "c" }]]],
    ["g", {}, [["path", { d: "M0 0" }]]],
    ["text", {}, [], { fill: "rgb(243, 244, 246)" }, "North"],
  ];
  const backdrop = (setup: (doc: Doc) => void, options?: SvgOptions, content = MARKS) => {
    const s = stage(content, setup);
    const live = s.svg.children.length;
    const text = options ? toSvgString(s.chart, options) : toSvgString(s.chart);
    const copy = s.doc.copy!;
    const rects = copy.children.filter((n) => n.tagName === "rect");
    // The probe that resolves the surface never stays in the live chart.
    expect(s.svg.children.length).toBe(live);
    s.destroy();
    return {
      text,
      order: copy.children.map((n) => n.tagName),
      rect: rects[0]?.attrs,
      count: rects.length,
    };
  };

  it("a dark chart carries its surface behind the marks, after the title, desc and defs", () => {
    const got = backdrop(dark);
    expect(got.order).toEqual(["title", "desc", "defs", "rect", "g", "text"]);
    // #16181d, the dark scheme's background, as a computed colour.
    expect(Object.fromEntries(got.rect!)).toEqual({
      width: "100%",
      height: "100%",
      fill: "rgb(22, 24, 29)",
    });
    expect(got.text).toContain(
      '<rect width="100%" height="100%" fill="rgb(22, 24, 29)"></rect><g>',
    );
  });

  it("a chart with nothing before its marks gets the backdrop first", () => {
    expect(backdrop(dark, undefined, [["g", {}, [["path", { d: "M0 0" }]]]]).order).toEqual([
      "rect",
      "g",
    ]);
  });

  it("a light chart, and a chart with no stylesheet, stay transparent", () => {
    expect(backdrop(sheet).count).toBe(0);
    expect(backdrop(() => {}).count).toBe(0);
    expect(
      backdrop((doc) => {
        doc.dark = true;
      }).count,
    ).toBe(0);
  });

  it("the page's own surface tokens win over the default, in the stylesheet's order", () => {
    expect(
      backdrop((doc) => {
        sheet(doc);
        doc.page["--axylo-background"] = "#0b1020";
      }).rect!.get("fill"),
    ).toBe("rgb(11, 16, 32)");
    expect(
      backdrop((doc) => {
        dark(doc);
        doc.page["--axylo-backdrop"] = "#faf7f0";
      }).rect!.get("fill"),
    ).toBe("rgb(250, 247, 240)");
    expect(
      backdrop((doc) => {
        dark(doc);
        doc.page["--axylo-backdrop"] = "#faf7f0";
        doc.page["--axylo-background"] = "#102030";
      }).rect!.get("fill"),
    ).toBe("rgb(16, 32, 48)");
    // A token that is not a colour paints nothing rather than something unrelated.
    expect(
      backdrop((doc) => {
        dark(doc);
        doc.page["--axylo-background"] = "12px";
      }).count,
    ).toBe(0);
  });

  it("an opaque surface whose last channel is 0 is not mistaken for a transparent one", () => {
    // #000000 and #101000 as computed colours: three components, so fully opaque.
    for (const [hex, computed] of [
      ["#000000", "rgb(0, 0, 0)"],
      ["#101000", "rgb(16, 16, 0)"],
    ] as const) {
      const got = backdrop((doc) => {
        sheet(doc);
        doc.page["--axylo-background"] = hex;
      });
      expect(got.rect?.get("fill"), hex).toBe(computed);
    }
    expect(backdrop(dark, { background: "rgb(0, 0, 0)" }).count).toBe(1);
    // A fourth component of 0 is transparent in either serialization.
    for (const clear of [
      "rgba(0, 0, 0, 0)",
      "rgba(22, 24, 29, 0)",
      "rgb(0 0 0 / 0)",
      "color(srgb 0 0 0 / 0)",
    ]) {
      expect(backdrop(dark, { background: clear }).count, clear).toBe(0);
    }
  });

  it("an explicit background is honoured as given; none and transparent draw no backdrop", () => {
    expect(backdrop(dark, { background: "#fff" }).rect!.get("fill")).toBe("#fff");
    expect(backdrop(sheet, { background: "#16181d" }).rect!.get("fill")).toBe("#16181d");
    expect(backdrop(() => {}, { background: "rebeccapurple" }).order).toEqual([
      "title",
      "desc",
      "defs",
      "rect",
      "g",
      "text",
    ]);
    expect(backdrop(dark, { background: "none" }).count).toBe(0);
    expect(backdrop(dark, { background: "transparent" }).count).toBe(0);
  });

  it("exportSvg takes the same options, and exportPng keeps its own background as the only fill", async () => {
    const s = stage(MARKS, dark);
    expect(await exportSvg(s.chart).text()).toBe(toSvgString(s.chart));
    expect(await exportSvg(s.chart, { background: "none" }).text()).toBe(
      toSvgString(s.chart, { background: "none" }),
    );
    expect(await exportSvg(s.chart, { background: "#fff" }).text()).toContain('fill="#fff"');
    const blobs: Blob[] = [];
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => {}, fillRect: () => {} }),
      toBlob: (done: (b: Blob) => void) => done(new Blob(["png"])),
    };
    Object.assign(s.doc, {
      createElement: (tag: string) => (tag === "canvas" ? canvas : new Node(tag, s.doc)),
    });
    Object.assign(s.doc.defaultView, {
      URL: {
        createObjectURL: (b: Blob) => {
          blobs.push(b);
          return "blob:1";
        },
        revokeObjectURL: () => {},
      },
      Image: class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(v: string) {
          if (v) queueMicrotask(() => this.onload?.());
        }
      },
    });
    await exportPng(s.chart);
    expect(await blobs[0]!.text()).toBe(toSvgString(s.chart, { background: "none" }));
    s.destroy();
  });
});

describe("axylo/export direction, numerals and markers", () => {
  const TEXTS: Spec[] = [
    ["defs", {}, [["marker", { id: "m" }]]],
    [
      "g",
      {},
      [
        ["text", {}, [], { "font-variant-numeric": "tabular-nums" }, "1,234"],
        ["text", {}, [], { direction: "ltr", "unicode-bidi": "isolate" }, "Q1 2026"],
        ["text", {}, [], {}, "שלום"],
      ],
    ],
    [
      "path",
      { d: "M0 0L5 5L9 0" },
      [],
      {
        "marker-start": 'url("https://app.test/report?q=1#m")',
        "marker-mid": 'url("https://app.test/report?q=1#m")',
      },
    ],
  ];
  const attr = (n: Node, k: string): string | null => n.attrs.get(k) ?? null;

  it('a chart under <html dir="rtl"> exports as rtl, with each override where it was made', () => {
    const s = stage(TEXTS, (doc) => {
      doc.page.direction = "rtl";
    });
    const text = toSvgString(s.chart);
    const copy = s.doc.copy!;
    expect(attr(copy, "direction")).toBe("rtl");
    expect(text).toMatch(/^<svg[^>]* direction="rtl"/);
    const [defs, group, path] = copy.children;
    const [numbers, quarter, plain] = group!.children;
    // Inherited from the stage: saying it again on every element would only grow the file.
    expect(attr(group!, "direction")).toBeNull();
    expect(attr(plain!, "direction")).toBeNull();
    expect(attr(numbers!, "direction")).toBeNull();
    // An element that turns back to ltr inside the rtl chart must say so, or it would inherit rtl.
    expect(attr(quarter!, "direction")).toBe("ltr");
    expect(attr(quarter!, "unicode-bidi")).toBe("isolate");
    expect(attr(plain!, "unicode-bidi")).toBeNull();
    expect(attr(numbers!, "font-variant-numeric")).toBe("tabular-nums");
    expect(attr(plain!, "font-variant-numeric")).toBeNull();
    const marker = attr(defs!.children[0]!, "id");
    expect(attr(path!, "marker-start")).toBe(`url(#${marker})`);
    expect(attr(path!, "marker-mid")).toBe(`url(#${marker})`);
    expect(attr(path!, "marker-end")).toBeNull();
    expect(attr(group!, "marker-start")).toBeNull();
    s.destroy();
  });

  it("tabular numerals set on the page reach the file once, on the stage", () => {
    const s = stage(TEXTS, (doc) => {
      doc.page["font-variant-numeric"] = "tabular-nums";
    });
    const text = toSvgString(s.chart);
    expect(text.match(/font-variant-numeric="tabular-nums"/g)?.length).toBe(1);
    expect(attr(s.doc.copy!, "font-variant-numeric")).toBe("tabular-nums");
    s.destroy();
  });

  it("a left-to-right chart without markers gains none of these attributes", () => {
    const s = stage([
      [
        "g",
        {},
        [
          ["text", {}, [], {}, "North"],
          ["path", { d: "M0 0" }],
        ],
      ],
    ]);
    const text = toSvgString(s.chart);
    expect(text).not.toMatch(
      /direction=|unicode-bidi=|font-variant-numeric=|marker-(start|mid|end)=/,
    );
    s.destroy();
  });
});
