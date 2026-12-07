declare module "preact" {
  export type RefObject<T> = { current?: T | null };
}

declare module "preact/hooks" {
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
}
