export type Resolution = "auto" | number;

// Filtered device pixels per group, measured on the iPhone 17.
const budgets = { regular: 100_000, clear: 266_000 };

// The largest automatic share: 1/2 for a group a loupe carries, 2/3 for a loupe,
// which at 1 misses the pacing floor after about 2 minutes of dragging on the iPhone 17.
export const autoCap = { group: 1, carried: 0.5, loupe: 2 / 3 };

export function copyResolution(resolution: Resolution, area: number, pixelRatio: number, variant: keyof typeof budgets, cap = autoCap.group) {
  if (typeof resolution === "number" && !Number.isNaN(resolution))
    return { share: Math.max(0.25, Math.min(1, resolution)), overBudget: false };
  for (const share of [1, 2 / 3, 0.5].filter(share => share <= cap)) {
    if (area * (pixelRatio * share) ** 2 <= budgets[variant]) return { share, overBudget: false };
  }
  return { share: 0.5, overBudget: true };
}
