import type { RefObject, VNode } from "preact";
import type { AxyloFrameworkEvents } from "@axylo/framework-core";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

function missingPeer(error: unknown): undefined {
  if ((error as { code?: string } | null)?.code === "ERR_MODULE_NOT_FOUND") return undefined;
  throw error;
}

// Keep the package entry importable in Node when the Preact peer is absent.
const [preact, hooks] = await Promise.all([
  import("preact").catch(missingPeer),
  import("preact/hooks").catch(missingPeer),
]);

export interface AxyloChartProps<Options, State, Point, Delta = never>
  extends AxyloControllerConfig<Options, State, Point, Delta> {
  readonly class?: string;
  readonly style?: string | Readonly<Record<string, string | number | null | undefined>>;
  readonly "aria-label"?: string;
  readonly id?: string;
  readonly onFocus?: AxyloFrameworkEvents["focus"];
  readonly onSelect?: AxyloFrameworkEvents["select"];
  readonly onHover?: AxyloFrameworkEvents["hover"];
  readonly onView?: AxyloFrameworkEvents["view"];
  readonly onDiagnostic?: AxyloFrameworkEvents["diagnostic"];
}

/** Returns the ref for a host whose children are owned by Axylo. */
export function useAxyloChart<Options, State, Point, Delta = never>(
  config: AxyloControllerConfig<Options, State, Point, Delta>,
): RefObject<HTMLDivElement> {
  if (!hooks) throw new Error("useAxyloChart requires preact/hooks");
  const { useEffect, useRef } = hooks;
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<AxyloController<Options, Point>>(null);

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
  });

  return host;
}

// Keep chart children out of Preact's reconciliation, including during hydration.
const chartContent = { __html: "" };

export function AxyloChart<Options, State, Point, Delta = never>({
  class: className, style, "aria-label": ariaLabel, id,
  events, onFocus, onSelect, onHover, onView, onDiagnostic,
  ...config
}: AxyloChartProps<Options, State, Point, Delta>): VNode {
  if (!preact) throw new Error("AxyloChart requires preact");
  const ref = useAxyloChart({
    ...config,
    events: {
      ...events,
      focus: onFocus ?? events?.focus,
      select: onSelect ?? events?.select,
      hover: onHover ?? events?.hover,
      view: onView ?? events?.view,
      diagnostic: onDiagnostic ?? events?.diagnostic,
    },
  });
  return preact.h("div", {
    ref, class: className, style, "aria-label": ariaLabel, id, dangerouslySetInnerHTML: chartContent,
  });
}
