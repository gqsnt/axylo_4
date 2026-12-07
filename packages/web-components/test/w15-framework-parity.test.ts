import { describe, expect, expectTypeOf, it, onTestFinished } from 'vitest';
import type { HoverDetail } from 'axylo/features/tooltip';
import type { ChartDriver, KeyboardReading, ShellHost } from 'axylo/shell';
import { FakeDocument, FakeElement } from '../../axylo/test/hierarchy/fake-dom.js';
import { registerAxyloChart, type AxyloChartElement } from '../src/index.js';

class ChartHost extends FakeElement {
  declare attributeChangedCallback?: (name: string, before: string | null, after: string | null) => void;
  declare connectedCallback?: () => void;
  declare disconnectedCallback?: () => void;

  shadowRoot: FakeElement | null = null;
  readonly events = new EventTarget();

  attachShadow({ mode }: ShadowRootInit): FakeElement {
    if (this.shadowRoot) throw new Error('Shadow root already attached');
    const root = Object.assign(new FakeElement(this.ownerDocument, '#shadow-root'), { mode });
    // Link for isConnected without adding the shadow tree to the host's light children.
    root.parentNode = this;
    return (this.shadowRoot = root);
  }

  override setAttribute(name: string, value: string): void {
    const before = this.getAttribute(name);
    super.setAttribute(name, value);
    this.notifyAttribute(name, before, value);
  }

  override removeAttribute(name: string): void {
    const before = this.getAttribute(name);
    super.removeAttribute(name);
    if (before !== null) this.notifyAttribute(name, before, null);
  }

  private notifyAttribute(name: string, before: string | null, after: string | null): void {
    const ctor = this.constructor as { observedAttributes?: readonly string[] };
    if (ctor.observedAttributes?.includes(name)) this.attributeChangedCallback?.(name, before, after);
  }

  override addEventListener(type: string, listener: EventListener): void {
    this.events.addEventListener(type, listener);
  }

  override removeEventListener(type: string, listener: EventListener): void {
    this.events.removeEventListener(type, listener);
  }

  dispatchEvent(event: Event): boolean {
    for (let target: FakeElement | null = this; target; target = target.parentNode) {
      if (target instanceof ChartHost) target.events.dispatchEvent(event);
      if (!event.bubbles) break;
    }
    return !event.defaultPrevented;
  }
}

interface Options {
  readonly values: readonly number[];
}

interface Point {
  readonly value: number;
}

const driver: ChartDriver<Options, Options, Point> = {
  kind: 'parity',
  prepare: (options) => ({ ok: true, state: options, dirty: 1 }),
  measureAndRender({ values }, { width, height }, svg) {
    svg.setAttribute('data-values', values.join(','));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  },
  summary: ({ values }) => `${values.length} points`,
  readPoint({ values }, index) {
    const value = values[index];
    return value === undefined ? null : { index, point: { value }, text: `Point ${index}: ${value}` };
  },
  navigate: (_state, current) => Math.max(current, 0),
  table: ({ values }, page, pageSize) => ({
    columns: ['Value'],
    rows: values.slice(page * pageSize, (page + 1) * pageSize).map((value) => [String(value)]),
    page,
    pageSize,
    total: values.length,
  }),
};

function fixture() {
  const doc = new FakeDocument();
  const parent = new ChartHost(doc, 'DIV');
  const host = new ChartHost(doc, 'AXYLO-CHART');
  doc.body.append(parent);
  host.setAttribute('width', '640');
  host.setAttribute('height', '360');
  const definitions = new Map<string, CustomElementConstructor>();
  const register = () => {
    registerAxyloChart('axylo-chart', {
      get: (name: string) => definitions.get(name),
      define(name: string, ctor: CustomElementConstructor) {
        definitions.set(name, ctor);
        // Simulate upgrading this existing node, preserving its own properties and connection.
        Object.setPrototypeOf(host, ctor.prototype);
        const { observedAttributes } = ctor as typeof ctor & { observedAttributes: readonly string[] };
        for (const attr of observedAttributes) {
          const value = host.getAttribute(attr);
          if (value !== null) host.attributeChangedCallback?.(attr, null, value);
        }
        if (host.isConnected) host.connectedCallback?.();
      },
    } as CustomElementRegistry, ChartHost as unknown as typeof HTMLElement);
    return host as unknown as AxyloChartElement<Options, Options, Point>;
  };
  const connect = () => {
    parent.append(host);
    host.connectedCallback?.();
  };
  onTestFinished(async () => {
    host.remove();
    host.disconnectedCallback?.();
    await Promise.resolve();
  });
  return { host, parent, register, connect };
}

function elements(root: FakeElement, tag: string) {
  return root.all((element) => element.tagName.toLowerCase() === tag);
}

describe('<axylo-chart> framework interoperability', () => {
  it('switches between light DOM and shadow DOM through attributes and properties', async () => {
    const { host, register, connect } = fixture();
    const el = register();
    el.driver = driver;
    el.options = { values: [11, 22] };
    connect();
    await el.ready;

    expect(el.shadow).toBe(false);
    expect(el.shadowRoot).toBeNull();
    expect(elements(host, 'svg')).toHaveLength(1);

    el.setAttribute('shadow', '');
    await el.ready;
    const root = host.shadowRoot!;
    expect(el.shadowRoot?.mode).toBe('open');
    expect(el.shadow).toBe(true);
    expect(elements(host, 'figure')).toHaveLength(0);
    expect(elements(root, 'svg')).toHaveLength(1);
    expect(elements(root, 'svg')[0]?.getAttribute('data-values')).toBe('11,22');

    el.shadow = false;
    await el.ready;
    expect(el.hasAttribute('shadow')).toBe(false);
    expect(host.shadowRoot).toBe(root);
    expect(elements(root, 'figure')).toHaveLength(0);
    expect(elements(root, 'slot')).toHaveLength(1);
    expect(elements(root, 'slot')[0]?.getAttribute('name')).toBeNull();
    expect(elements(host, 'svg')).toHaveLength(1);
    expect(elements(host, 'svg')[0]?.getAttribute('data-values')).toBe('11,22');

    el.setAttribute('shadow', '');
    await el.ready;
    expect(host.shadowRoot).toBe(root);
    expect(elements(root, 'slot')).toHaveLength(0);
    expect(elements(root, 'svg')).toHaveLength(1);
    expect(elements(host, 'figure')).toHaveLength(0);
  });

  it('preserves driver and options assigned to a connected element before registration', async () => {
    const { host, register, connect } = fixture();
    const options = { values: [42] };
    Object.assign(host, { driver, options });
    connect();
    expect(Object.hasOwn(host, 'driver')).toBe(true);
    expect(Object.hasOwn(host, 'options')).toBe(true);
    expect(elements(host, 'figure')).toHaveLength(0);

    const el = register();
    await el.ready;
    expect(el.driver).toBe(driver);
    expect(el.options).toBe(options);
    expect(Object.hasOwn(el, 'driver')).toBe(false);
    expect(Object.hasOwn(el, 'options')).toBe(false);
    expect(elements(host, 'svg')[0]?.getAttribute('data-values')).toBe('42');
  });

  it('opens and closes the requested table page, focuses a point, and resizes the rendered chart', async () => {
    const { host, register, connect } = fixture();
    const el = register();
    el.driver = driver;
    el.options = { values: Array.from({ length: 101 }, (_, index) => index) };
    connect();
    await el.ready;

    expect(elements(host, 'table')).toHaveLength(0);
    el.openTable(1);
    expect(elements(host, 'table')).toHaveLength(1);
    expect(elements(host, 'tbody')[0]?.textContent).toBe('100');
    el.closeTable();
    expect(elements(host, 'table')).toHaveLength(0);

    el.focusPoint(2);
    expect(el.chart?.readout()).toEqual({ index: 2, point: { value: 2 }, text: 'Point 2: 2' });
    const svg = elements(host, 'svg')[0]!;
    expect(host.ownerDocument.activeElement).toBe(svg);
    expect(svg.getAttribute('viewBox')).toBe('0 0 640 360');

    const rendered = new Promise<void>((resolve) => {
      const unsubscribe = el.chart!.on('render', () => {
        unsubscribe();
        resolve();
      });
    });
    el.resize(320, 180);
    await rendered;
    expect(svg.getAttribute('viewBox')).toBe('0 0 320 180');
  });

  it('forwards focus, select, and hover as bubbling, composed CustomEvents with their full details', async () => {
    const { host, parent, register, connect } = fixture();
    const el = register();
    const received = {
      'axylo-focus': [] as CustomEvent<unknown>[],
      'axylo-select': [] as CustomEvent<unknown>[],
      'axylo-hover': [] as CustomEvent<unknown>[],
    };
    const delegated: Event[] = [];
    for (const type of ['axylo-focus', 'axylo-select', 'axylo-hover'] as const) {
      el.addEventListener(type, (event) => {
        expectTypeOf(event).toExtend<CustomEvent<unknown>>();
        received[type].push(event);
      });
      parent.addEventListener(type, (event) => delegated.push(event));
    }

    let emit: ShellHost<Options, Point>['emit'];
    el.features = [{ id: 'events', setup: (shell) => { emit = shell.emit; } }];
    el.shadow = true;
    el.driver = driver;
    el.options = { values: [11, 22, 33] };
    connect();
    await el.ready;

    const reading: KeyboardReading<Point> = { index: 1, point: { value: 22 }, text: 'Point 1: 22' };
    const hoverReading: KeyboardReading<Point> = { index: 2, point: { value: 33 }, text: 'Point 2: 33' };
    const hover: HoverDetail & KeyboardReading<Point> = {
      ...hoverReading,
      px: 120,
      py: 80,
      label: hoverReading.text,
      reading: hoverReading,
    };
    el.focusPoint(1);
    expect(elements(host.shadowRoot!, 'svg')[0]!.dispatch('keydown', { key: 'Enter' }).defaultPrevented).toBe(true);
    expect(emit).toBeTypeOf('function');
    emit!('hover', hover);

    const details = { 'axylo-focus': reading, 'axylo-select': reading, 'axylo-hover': hover };
    for (const type of ['axylo-focus', 'axylo-select', 'axylo-hover'] as const) {
      expect(received[type]).toHaveLength(1);
      const event = received[type][0]!;
      expect(event).toBeInstanceOf(CustomEvent);
      expect(event.bubbles).toBe(true);
      expect(event.composed).toBe(true);
      expect(event.detail).toEqual(details[type]);
    }
    expect(delegated).toEqual([
      received['axylo-focus'][0],
      received['axylo-select'][0],
      received['axylo-hover'][0],
    ]);
  });
});
