import crypto from 'node:crypto';
import type { AppConfig } from '../../config/env.js';

export interface VerifierKeyEntry {
  keyId: number;
  pem: string;
}

export interface AdmobKeyProvider {
  getPublicKeyPem(keyId: number, forceRefresh?: boolean): Promise<string | null>;
}

/**
 * Fetches and caches Google's official AdMob rewarded SSV public verifier keys
 * (`https://gstatic.com/admob/reward/verifier-keys.json`) with TTL caching and
 * automatic refresh on key rotation (when an unknown `key_id` arrives).
 */
export class GoogleAdmobKeyProvider implements AdmobKeyProvider {
  private cache = new Map<number, string>();
  private fetchedAtMs = 0;

  constructor(
    private readonly keysUrl: string,
    private readonly cacheTtlMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getPublicKeyPem(keyId: number, forceRefresh = false): Promise<string | null> {
    const expired = Date.now() - this.fetchedAtMs >= this.cacheTtlMs;
    if (forceRefresh || expired || this.cache.size === 0) {
      await this.refresh();
    }
    return this.cache.get(keyId) ?? null;
  }

  private async refresh(): Promise<void> {
    const res = await this.fetchImpl(this.keysUrl, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Failed to fetch AdMob verifier keys: HTTP ${res.status}`);
    }
    const data = (await res.json()) as { keys?: VerifierKeyEntry[] };
    const next = new Map<number, string>();
    for (const entry of data.keys ?? []) {
      if (typeof entry.keyId === 'number' && typeof entry.pem === 'string') {
        next.set(entry.keyId, entry.pem);
      }
    }
    this.cache = next;
    this.fetchedAtMs = Date.now();
  }
}

export interface ParsedSsvCallback {
  signedContent: string;
  signatureBase64Url: string;
  keyId: number;
  adUnit: string | null;
  customData: string;
  rewardItem: string | null;
  rewardAmount: number | null;
  timestampMs: number;
  transactionId: string;
}

/**
 * Parses the raw query string per Google's official AdMob SSV specification:
 * Everything before `&signature=` (preserving original encoding and parameter order)
 * is the exact UTF-8 message signed with ECDSA SHA-256.
 */
export function parseAdmobSsvRawQuery(rawQuery: string): ParsedSsvCallback | { error: string } {
  const sigMarker = '&signature=';
  const sigIdx = rawQuery.indexOf(sigMarker);
  if (sigIdx === -1) {
    return { error: 'missing_signature' };
  }

  const signedContent = rawQuery.slice(0, sigIdx);
  const params = new URLSearchParams(rawQuery);

  const signatureBase64Url = params.get('signature');
  const keyIdRaw = params.get('key_id');
  const customData = params.get('custom_data');
  const transactionId = params.get('transaction_id');
  const timestampRaw = params.get('timestamp');

  if (!signatureBase64Url || !keyIdRaw || !customData || !transactionId || !timestampRaw) {
    return { error: 'missing_required_fields' };
  }

  const keyId = Number(keyIdRaw);
  const timestampMs = Number(timestampRaw);
  if (!Number.isInteger(keyId) || !Number.isFinite(timestampMs)) {
    return { error: 'invalid_numeric_fields' };
  }

  const rewardAmountRaw = params.get('reward_amount');
  const rewardAmount = rewardAmountRaw !== null ? Number(rewardAmountRaw) : null;

  return {
    signedContent,
    signatureBase64Url,
    keyId,
    adUnit: params.get('ad_unit'),
    customData,
    rewardItem: params.get('reward_item'),
    rewardAmount: rewardAmount !== null && Number.isFinite(rewardAmount) ? rewardAmount : null,
    timestampMs,
    transactionId,
  };
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export async function verifyAdmobSsvSignature(
  parsed: ParsedSsvCallback,
  keyProvider: AdmobKeyProvider,
): Promise<{ valid: boolean; reason?: string }> {
  let pem = await keyProvider.getPublicKeyPem(parsed.keyId, false);
  if (!pem) {
    // Handle Google key rotation by refreshing once on unknown key_id.
    pem = await keyProvider.getPublicKeyPem(parsed.keyId, true);
  }
  if (!pem) {
    return { valid: false, reason: 'unknown_key_id' };
  }

  try {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(parsed.signedContent, 'utf8');
    verifier.end();
    const signature = decodeBase64Url(parsed.signatureBase64Url);
    const ok = verifier.verify(pem, signature);
    return ok ? { valid: true } : { valid: false, reason: 'invalid_signature' };
  } catch {
    return { valid: false, reason: 'signature_verification_error' };
  }
}

export function validateAdmobSsvBusinessRules(
  parsed: ParsedSsvCallback,
  config: AppConfig['admob'],
  nowMs: number,
): { valid: boolean; reason?: string } {
  const maxSkewMs = config.ssvMaxClockSkewSeconds * 1000;
  if (Math.abs(nowMs - parsed.timestampMs) > maxSkewMs) {
    return { valid: false, reason: 'timestamp_out_of_range' };
  }
  if (parsed.adUnit && config.allowedAdUnitIds.length > 0 && !config.allowedAdUnitIds.includes(parsed.adUnit)) {
    return { valid: false, reason: 'disallowed_ad_unit' };
  }
  if (parsed.rewardItem !== null && parsed.rewardItem !== config.expectedRewardItem) {
    return { valid: false, reason: 'unexpected_reward_item' };
  }
  if (parsed.rewardAmount !== null && parsed.rewardAmount !== config.expectedRewardAmount) {
    return { valid: false, reason: 'unexpected_reward_amount' };
  }
  return { valid: true };
}
