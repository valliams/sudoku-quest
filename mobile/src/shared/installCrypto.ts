import * as ExpoCrypto from 'expo-crypto';

/**
 * Hermes has no `crypto` global. Without this, `generateUuid` would fall back to `Math.random`,
 * and those ids are used as globally unique sync and idempotency keys.
 */
const scope = globalThis as { crypto?: unknown };
if (!scope.crypto) {
  scope.crypto = {
    randomUUID: ExpoCrypto.randomUUID,
    getRandomValues: ExpoCrypto.getRandomValues,
  };
}
