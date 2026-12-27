// A named 32-bit stream for each column or relationship. Never used for security.
export function stream(seed: string, path: string) {
  let state = 2166136261;
  const text = seed.length + ":" + seed + path;
  for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 16777619);
  return (i: number, salt = 0) => {
    let n = state + Math.imul(i + 1, 0x9e3779b1) + Math.imul(salt, 0x85ebca77);
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
}
export function shuffle(list: number[], seed: string, path: string) {
  const random = stream(seed, path);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random(i) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Compare the draw with a normalized cumulative distribution. Multiplying
// the draw by a subnormal total can round it all the way up to the total.
export function weightedIndex(weights: readonly number[]) {
  let total = 0;
  const bounds = Float64Array.from(weights, (weight) => (total += weight));
  for (let i = 0; i < bounds.length; ++i) bounds[i] /= total;
  return (draw: number) => {
    let lo = 0,
      hi = bounds.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bounds[mid] <= draw) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}
