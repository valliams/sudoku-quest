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

export interface SyncOutcome {
  status: 'synced' | 'failed' | 'signed_out';
  /** Games from other devices that were added here. */
  downloaded: number;
}

/** The most events the API accepts in one request. */
const BATCH_SIZE = 100;
const FAR_FUTURE = '9999-12-31T00:00:00.000Z';

export class SyncService {
  private running = false;
  private inFlight: Promise<SyncOutcome> | null = null;

  constructor(
    private readonly syncRepo: SyncRepository,
    private readonly apiClient: ApiClient,
    private readonly isAuthenticated: () => Promise<boolean>,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  /**
   * Uploads everything that is queued, then downloads what other devices added.
   * Overlapping calls share one run. `force` also retries events that are waiting out a backoff.
   */
  sync(force = false): Promise<SyncOutcome> {
    this.inFlight ??= this.run(force).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** Resolves once no sync is running. */
  async idle(): Promise<void> {
    await this.inFlight?.catch(() => undefined);
  }

  private async run(force: boolean): Promise<SyncOutcome> {
    if (!(await this.isAuthenticated())) return { status: 'signed_out', downloaded: 0 };
    let downloaded = 0;
    try {
      for (;;) {
        const batch = await this.flushOutbox(BATCH_SIZE, force);
        if (batch.deferred > 0 || batch.skippedReason) return await this.failure(downloaded);
        if (batch.uploaded + batch.rejected === 0) break;
      }
      for (;;) {
        const cursor = (await this.syncRepo.getMetadata('sync_cursor')) ?? undefined;
        const page = await this.apiClient.getSyncChanges(cursor);
        const nowIso = this.nowFn().toISOString();
        downloaded += await this.syncRepo.applyRemoteChanges(page.changes, page.nextCursor, nowIso);
        if (page.changes.length === 0 || page.nextCursor === cursor) break;
      }
      const syncedAt = this.nowFn().toISOString();
      await this.syncRepo.setMetadata('last_sync_at', syncedAt, syncedAt);
      return { status: 'synced', downloaded };
    } catch {
      return this.failure(downloaded);
    }
  }

  /** The API client drops the session when the server rejects it; that needs a new sign-in. */
  private async failure(downloaded: number): Promise<SyncOutcome> {
    return { status: (await this.isAuthenticated()) ? 'failed' : 'signed_out', downloaded };
  }

  async flushOutbox(batchSize = BATCH_SIZE, force = false): Promise<SyncRunSummary> {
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
      const pending = await this.syncRepo.getPendingBatch(batchSize, force ? FAR_FUTURE : nowIso);
      if (pending.length === 0) {
        return summary;
      }

      try {
        const response = await this.apiClient.uploadSyncEvents(
          pending.map((evt) => ({
            eventId: evt.eventId,
            eventType: evt.eventType,
            schemaVersion: evt.schemaVersion,
            clientCreatedAt: evt.createdAt,
            payload: evt.payload,
          })),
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

        // `response.nextCursor` is ignored: it also covers events of other devices that have not
        // been downloaded yet. Only `applyRemoteChanges` may advance the cursor.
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
