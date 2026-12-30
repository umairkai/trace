import type { StepLimitOption, StepLimitPreset } from '../types/execution';

export const DEFAULT_MAX_STEPS: StepLimitPreset = 500;
export const MAX_STEPS_HARD_LIMIT: StepLimitPreset = 10000;

export const STEP_LIMIT_PRESETS: readonly StepLimitOption[] = [
  { value: 500, label: 'Default', description: '500 steps' },
  { value: 2000, label: 'Extended', description: '2,000 steps' },
  { value: 10000, label: 'Advanced', description: '10,000 steps' },
];

export function isStepLimitPreset(value: unknown): value is StepLimitPreset {
  return value === 500 || value === 2000 || value === 10000;
}

/**
 * Clamp any requested step limit to the engine's safe range `[1, MAX_STEPS_HARD_LIMIT]`.
 * Non-finite or non-positive values fall back to `fallback` (also clamped).
 */
export function clampMaxSteps(
  value: number | undefined,
  fallback: number = DEFAULT_MAX_STEPS,
): number {
  const safeFallback =
    Number.isFinite(fallback) && fallback >= 1
      ? Math.min(Math.floor(fallback), MAX_STEPS_HARD_LIMIT)
      : DEFAULT_MAX_STEPS;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    return safeFallback;
  }
  return Math.min(Math.floor(value), MAX_STEPS_HARD_LIMIT);
}

/**
 * Choose a cooperative timeout scaled to the configured step budget so larger
 * legitimate traces can complete while infinite loops remain tightly bounded.
 */
export function resolveTimeoutMsForSteps(maxSteps: number, baseTimeoutMs = 5000): number {
  const clamped = clampMaxSteps(maxSteps);
  if (clamped <= 500) return baseTimeoutMs;
  if (clamped <= 2000) return Math.max(baseTimeoutMs, 10000);
  return Math.max(baseTimeoutMs, 20000);
}
