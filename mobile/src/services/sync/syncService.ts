import { ApiError, type ApiClient } from '../api/apiClient';
import type { SyncRepository } from '../../data/repositories/syncRepository';
import { computeBackoffDelayMs } from '../../shared/utils';

export interface SyncRunSummary {
  uploaded: number;
  accepted: number;
  duplicates: number;
  rejected: number;
  deferred: number;
  skippedReason?: string;
}

export class SyncService {
  private running = false;

  constructor(
    private readonly syncRepo: SyncRepository,
    private readonly apiClient: ApiClient,
    private readonly isAuthenticated: () => Promise<boolean>,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  async flushOutbox(batchSize = 25): Promise<SyncRunSummary> {
    if (this.running) {
      return { uploaded: 0, accepted: 0, duplicates: 0, rejected: 0, deferred: 0, skippedReason: 'already_running' };
    }

    const authed = await this.isAuthenticated();
    if (!authed) {
      return { uploaded: 0, accepted: 0, duplicates: 0, rejected: 0, deferred: 0, skippedReason: 'guest_local_only' };
    }

    this.running = true;
    const summary: SyncRunSummary = {
      uploaded: 0,
      accepted: 0,
      duplicates: 0,
      rejected: 0,
      deferred: 0,
    };

    try {
      const now = this.nowFn();
      const nowIso = now.toISOString();
      const pending = await this.syncRepo.getPendingBatch(batchSize, nowIso);
      if (pending.length === 0) {
        return summary;
      }

      const cursor = (await this.syncRepo.getMetadata('sync_cursor')) ?? undefined;

      try {
        const response = await this.apiClient.uploadSyncEvents(
          pending.map((evt) => ({
            eventId: evt.eventId,
            eventType: evt.eventType,
            schemaVersion: evt.schemaVersion,
            clientCreatedAt: evt.createdAt,
            payload: evt.payload,
          })),
          cursor,
        );

        summary.uploaded = pending.length;

        const resultMap = new Map(response.results.map((r) => [r.eventId, r]));
        for (const evt of pending) {
          const outcome = resultMap.get(evt.eventId);
          if (!outcome) {
            // Unexpected partial response: retry with backoff.
            const nextAt = new Date(now.getTime() + computeBackoffDelayMs(evt.attempts)).toISOString();
            await this.syncRepo.scheduleRetry(evt.eventId, evt.attempts + 1, nextAt, 'Missing server acknowledgement');
            summary.deferred++;
            continue;
          }

          if (outcome.status === 'accepted') {
            await this.syncRepo.markAcknowledged(evt.eventId, 'accepted', nowIso, null);
            summary.accepted++;
          } else if (outcome.status === 'duplicate') {
            await this.syncRepo.markAcknowledged(evt.eventId, 'duplicate', nowIso, null);
            summary.duplicates++;
          } else {
            await this.syncRepo.markAcknowledged(evt.eventId, 'rejected', nowIso, outcome.reason ?? 'Rejected by server');
            summary.rejected++;
          }
        }

        if (response.nextCursor) {
          await this.syncRepo.setMetadata('sync_cursor', response.nextCursor, nowIso);
        }
        await this.syncRepo.setMetadata('last_sync_at', response.serverTime, nowIso);
      } catch (err) {
        // Drop only batches the server says are malformed. Auth, routing, throttling and server
        // errors can recover, and dropping them would lose player history.
        const isPermanentClientError =
          err instanceof ApiError && (err.status === 400 || err.status === 413 || err.status === 422);
        const message = err instanceof Error ? err.message : 'Network error';

        for (const evt of pending) {
          if (isPermanentClientError) {
            await this.syncRepo.markAcknowledged(evt.eventId, 'rejected', nowIso, message);
            summary.rejected++;
          } else {
            const nextAt = new Date(now.getTime() + computeBackoffDelayMs(evt.attempts)).toISOString();
            await this.syncRepo.scheduleRetry(evt.eventId, evt.attempts + 1, nextAt, message);
            summary.deferred++;
          }
        }
      }

      return summary;
    } finally {
      this.running = false;
    }
  }
}
