/** Subtract the inclusive integer intervals `cuts` from `intervals`. */
export function subtract(intervals: [number, number][], cuts: [number, number][]): [number, number][] {
  let out = intervals.slice();
  for (const [cs, ce] of cuts) {
    const next: [number, number][] = [];
    for (const [s, e] of out) {
      if (ce < s || cs > e) {
        next.push([s, e]);
        continue;
      }
      if (s < cs) next.push([s, cs - 1]);
      if (e > ce) next.push([ce + 1, e]);
    }
    out = next;
  }
  return out;
}
