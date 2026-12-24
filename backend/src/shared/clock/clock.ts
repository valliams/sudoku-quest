export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

export function utcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function nextUtcMidnight(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0));
}

export function buildEntitlementWindow(now: Date) {
  return {
    entitlementDate: utcDateString(now),
    serverTime: now.toISOString(),
    nextResetAt: nextUtcMidnight(now).toISOString(),
    policy: 'UTC' as const,
  };
}
