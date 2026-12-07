import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
  type PropType,
} from "vue";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

// Each driver supplies its own option, state, point, and delta types at runtime.
type ChartConfig = AxyloControllerConfig<any, any, any, any>;
type ChartProps = Omit<ChartConfig, "sink" | "events" | "onReady">;

export const AxyloChart = defineComponent({
  name: "AxyloChart",
  props: {
    driver: { type: Object as PropType<ChartProps["driver"]>, required: true },
    options: { type: null, required: true },
    features: { type: Array as PropType<ChartProps["features"]> },
    theme: { type: Object as PropType<ChartProps["theme"]> },
    focusable: { type: Boolean, default: undefined },
    size: { type: Object as PropType<ChartProps["size"]> },
    hydrate: { type: Boolean, default: undefined },
  },
  emits: ["focus", "select", "hover", "view", "diagnostic", "ready"],
  setup(props: Readonly<ChartProps>, { emit, expose }) {
    const host = shallowRef<HTMLElement | null>(null);
    let controller: AxyloController<any, any> | undefined;

    const events: ChartConfig["events"] = {
      focus: (detail) => emit("focus", detail),
      select: (detail) => emit("select", detail),
      hover: (detail) => emit("hover", detail),
      view: (detail) => emit("view", detail),
      diagnostic: (detail) => emit("diagnostic", detail),
    };
    const onReady: ChartConfig["onReady"] = (chart) => emit("ready", chart);
    const readConfig = (): ChartConfig => {
      const { driver, options, features, theme, focusable, size, hydrate } = props;
      return {
        driver,
        options,
        features,
        theme,
        focusable,
        size: size && { width: size.width, height: size.height },
        hydrate,
        events,
        onReady,
      };
    };

    onMounted(() => {
      if (host.value) controller = createAxyloController(host.value, readConfig());
    });
    watch(readConfig, (config) => controller?.update(config));
    onBeforeUnmount(() => {
      const mounted = controller;
      controller = undefined;
      mounted?.destroy();
    });

    expose({
      getChart: () => controller?.chart ?? null,
      openTable: (page?: number) => controller?.chart?.openTable(page),
      closeTable: () => controller?.chart?.closeTable(),
      focusPoint: (index?: number) => controller?.chart?.focus(index),
      resize: (width?: number, height?: number) => controller?.resize(width, height),
    });

    return () => h("div", { ref: host });
  },
});
