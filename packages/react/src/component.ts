import type { AxyloChartHandle, AxyloFrameworkEvents } from "@axylo/framework-core";
import {
  createElement,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type ReactElement,
  type Ref,
  type RefAttributes,
} from "react";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

export interface AxyloChartProps<Options, State, Point, Delta = never>
  extends Omit<AxyloControllerConfig<Options, State, Point, Delta>, "events"> {
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly id?: string;
  readonly dir?: string;
  readonly role?: string;
  readonly "aria-label"?: string;
  readonly onFocus?: AxyloFrameworkEvents["focus"];
  readonly onSelect?: AxyloFrameworkEvents["select"];
  readonly onHover?: AxyloFrameworkEvents["hover"];
  readonly onView?: AxyloFrameworkEvents["view"];
  readonly onDiagnostic?: AxyloFrameworkEvents["diagnostic"];
}

export interface AxyloChartRef<Options, Point> {
  readonly chart: AxyloChartHandle<Options, Point> | null;
  openTable(page?: number): void;
  closeTable(): void;
  focusPoint(index?: number): void;
  resize(width?: number, height?: number): void;
}

function renderChart<Options, State, Point, Delta>(
  {
    className, style, id, dir, role, "aria-label": ariaLabel,
    onFocus, onSelect, onHover, onView, onDiagnostic,
    ...chartProps
  }: AxyloChartProps<Options, State, Point, Delta>,
  ref: Ref<AxyloChartRef<Options, Point>>,
) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<AxyloController<Options, Point> | null>(null);
  const config = {
    ...chartProps,
    events: {
      focus: onFocus,
      select: onSelect,
      hover: onHover,
      view: onView,
      diagnostic: onDiagnostic,
    },
  };

  // Each effect setup owns a controller, including setups replayed by StrictMode.
  useEffect(() => {
    if (!host.current) return;
    const mounted = createAxyloController(host.current, config);
    controller.current = mounted;
    return () => {
      controller.current = null;
      mounted.destroy();
    };
  }, []);

  useEffect(() => {
    controller.current?.update(config);
  }, [config]);

  useImperativeHandle(ref, () => ({
    get chart() {
      return controller.current?.chart ?? null;
    },
    openTable(page) {
      controller.current?.chart?.openTable(page);
    },
    closeTable() {
      controller.current?.chart?.closeTable();
    },
    focusPoint(index) {
      controller.current?.chart?.focus(index);
    },
    resize(width, height) {
      controller.current?.resize(width, height);
    },
  }), []);

  return createElement("div", { ref: host, className, style, id, dir, role, "aria-label": ariaLabel });
}

// forwardRef preserves the runtime component but erases the chart driver's type parameters.
export const AxyloChart = forwardRef<
  AxyloChartRef<unknown, unknown>,
  AxyloChartProps<unknown, unknown, unknown>
>(renderChart) as <
  Options, State, Point, Delta = never,
>(
  props: AxyloChartProps<Options, State, Point, Delta> & RefAttributes<AxyloChartRef<Options, Point>>,
) => ReactElement;
