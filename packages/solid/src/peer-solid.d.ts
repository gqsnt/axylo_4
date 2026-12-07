declare module "solid-js" {
  export type Accessor<T> = () => T;
  export function createEffect(callback: () => void): void;
  export function onMount(callback: () => void): void;
  export function onCleanup(callback: () => void): void;
}
