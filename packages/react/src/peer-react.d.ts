declare module "react" {
  const cleanupReturn: unique symbol;
  type Cleanup = () => void | { [cleanupReturn]: never };

  export interface RefObject<T> {
    current: T;
  }

  type RefCallback<T> = {
    bivarianceHack(instance: T | null): void | Cleanup;
  }["bivarianceHack"];

  export type Ref<T> = RefCallback<T> | RefObject<T | null> | null;

  export interface RefAttributes<T> {
    key?: string | number | bigint | null;
    ref?: Ref<T>;
  }

  export interface CSSProperties {
    [property: string]: string | number | undefined;
  }

  export interface ReactElement<P = unknown> {
    type: string | ((props: never) => ReactNode);
    props: P;
    key: string | null;
  }

  type ReactNode = ReactElement | string | number | bigint | boolean | null | undefined | Iterable<ReactNode>;

  export interface ForwardRefExoticComponent<P> {
    (props: P): ReactNode;
    readonly $$typeof: symbol;
    displayName?: string;
  }

  export function createElement<P>(
    type: string | ((props: P) => ReactNode),
    props?: (P & { key?: RefAttributes<never>["key"] }) | null,
    ...children: ReactNode[]
  ): ReactElement<P>;
  export function forwardRef<T, P = object>(
    render: (props: Omit<P, "ref">, ref: Ref<T>) => ReactNode,
  ): ForwardRefExoticComponent<Omit<P, "ref"> & RefAttributes<T>>;
  export function useEffect(effect: () => void | Cleanup, deps?: readonly unknown[]): void;
  export function useImperativeHandle<T, R extends T>(
    ref: Ref<T> | undefined,
    create: () => R,
    deps?: readonly unknown[],
  ): void;
  export function useRef<T>(initialValue: T): RefObject<T>;
  export function useRef<T>(initialValue: T | null): RefObject<T | null>;
  export function useRef<T>(initialValue: T | undefined): RefObject<T | undefined>;
}
