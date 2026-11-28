export function roleAnimationScale(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= .5 && value <= 2 ? value : 1;
}
