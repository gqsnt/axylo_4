declare module "react" {
  const cleanupReturn: unique symbol;
  type Cleanup = () => void | { [cleanupReturn]: never };

  export function useEffect(effect: () => void | Cleanup, deps?: readonly unknown[]): void;
}
