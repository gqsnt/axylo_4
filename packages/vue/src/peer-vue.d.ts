declare module "vue" {
  export type PropType<T> = (new (...args: never[]) => T) | (() => T);

  export interface ShallowRef<T> {
    value: T;
  }

  export interface VNode {
    readonly type: string | object | symbol;
    readonly props: Record<string, unknown> | null;
  }

  type PropOptions<T> = {
    type: PropType<T> | null;
    required?: boolean;
    default?: T;
  };

  interface SetupContext<Event extends string> {
    emit(event: Event, ...args: unknown[]): void;
    expose(exposed: Record<string, unknown>): void;
  }

  interface ComponentOptions<Props, Event extends string> {
    name?: string;
    props: { [Key in keyof Props]-?: PropOptions<Props[Key]> };
    emits: readonly Event[];
    setup(props: Readonly<Props>, context: SetupContext<Event>): () => VNode;
  }

  export function defineComponent<Props, Event extends string>(
    options: ComponentOptions<Props, Event>,
  ): ComponentOptions<Props, Event> & { new (): { $props: Props } };

  export function h(type: string, props?: Record<string, unknown> | null): VNode;
  export function onMounted(callback: () => void): void;
  export function onBeforeUnmount(callback: () => void): void;
  export function shallowRef<T>(value: T): ShallowRef<T>;
  export function watch<T>(
    source: () => T,
    callback: (value: T, previousValue: T) => void,
    options?: { deep?: boolean },
  ): () => void;
}
