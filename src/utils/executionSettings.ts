import { DEFAULT_MAX_STEPS, isStepLimitPreset } from '../engine';
import type { StepLimitPreset } from '../types/execution';

export const STEP_LIMIT_STORAGE_KEY = 'trace.step-limit';

export function loadStoredStepLimit(): StepLimitPreset {
  try {
    const raw = window.localStorage.getItem(STEP_LIMIT_STORAGE_KEY);
    if (!raw) return DEFAULT_MAX_STEPS;
    const parsed = Number(raw);
    return isStepLimitPreset(parsed) ? parsed : DEFAULT_MAX_STEPS;
  } catch {
    return DEFAULT_MAX_STEPS;
  }
}

export function saveStoredStepLimit(limit: StepLimitPreset): void {
  try {
    window.localStorage.setItem(STEP_LIMIT_STORAGE_KEY, String(limit));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
