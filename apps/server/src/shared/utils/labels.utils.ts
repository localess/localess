/**
 * Returns true if two optional string arrays contain the same elements (order-insensitive).
 * Both undefined and empty-array are treated as equivalent.
 * @param {string[] | undefined} first - first labels array
 * @param {string[] | undefined} second - second labels array
 * @return {boolean} true if both arrays contain the same elements
 */
export function isLabelsEqual(first?: string[], second?: string[]): boolean {
  const [a, b] = [first ?? [], second ?? []];
  if (a.length !== b.length) return false;
  return [...a].sort().join(',') === [...b].sort().join(',');
}
