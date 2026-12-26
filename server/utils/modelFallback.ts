// Per-model cooldown tracker keeps temporary provider failures from stalling user flows.
const modelCooldownUntil = new Map<string, number>();

export const isModelInCooldown = (model: string): boolean =>
  (modelCooldownUntil.get(model) ?? 0) > Date.now();

export const markModelRateLimited = (model: string, msg = ''): void => {
  const lower = msg.toLowerCase();
  const isDailyLimit = lower.includes('per day') || lower.includes('daily');
  const isTimeout = lower.includes('timed out') || lower.includes('timeout');
  const cooldownMs = isDailyLimit ? 15 * 60_000 : isTimeout ? 5 * 60_000 : 45_000;
  modelCooldownUntil.set(model, Date.now() + cooldownMs);
};

export const isQuotaOrTransientError = (err: unknown): boolean => {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status: unknown }).status)
      : 0;
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('timeout')
  );
};

export function dedupeModels(models: string[]): string[] {
  return Array.from(new Set(models.filter(Boolean)));
}

export function orderCandidatesWithCooldown(candidates: string[]): string[] {
  const active = candidates.filter((model) => !isModelInCooldown(model));
  const cooled = candidates.filter((model) => isModelInCooldown(model));
  return [...active, ...cooled];
}
