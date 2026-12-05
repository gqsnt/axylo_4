/** Place labels in desired y order. Reserve one gap below this row for each label still to come. */
export function labelRows(count: number, gap: number, top: number, bottom: number) {
  return (desired: number): number => {
    count--;
    const y = Math.min(Math.max(top, desired), bottom - count * gap);
    top = y + gap;
    return y;
  };
}
