/** Remaining percent from T3 usedPercent. */
export function remainingPercent(usedPercent) {
  if (!Number.isFinite(usedPercent)) return null;
  return Math.round(100 - usedPercent);
}
