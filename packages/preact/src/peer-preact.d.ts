declare module "preact" {
  export type RefObject<T> = { current: T | null };
  export type ComponentChildren = VNode | string | number | bigint | boolean | null | undefined |
    readonly ComponentChildren[];
  export type VNode<Props = any> = {
    type: string | ((props: Props) => ComponentChildren);
    props: Props;
    key: string | number | null;
  };
  export function h<Props extends object>(
    type: string,
    props: Props | null,
    ...children: ComponentChildren[]
  ): VNode<Props>;
}

declare module "preact/hooks" {
  import type { RefObject } from "preact";

  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useRef<T>(initial: T | null): RefObject<T>;
}
