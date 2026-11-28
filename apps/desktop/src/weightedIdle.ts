export type IdleAnimation = { animation: string; weight: number };

export function chooseIdle(entries: IdleAnimation[], fallback = "", random = Math.random()): string {
  const active = entries.filter((entry) => entry.animation && Number.isFinite(entry.weight) && entry.weight > 0);
  const total = active.reduce((sum, entry) => sum + entry.weight, 0);
  if (!total) return fallback;
  let remaining = Math.max(0, Math.min(random, 1)) * total;
  for (const entry of active) {
    remaining -= entry.weight;
    if (remaining < 0) return entry.animation;
  }
  return active[active.length - 1].animation;
}
