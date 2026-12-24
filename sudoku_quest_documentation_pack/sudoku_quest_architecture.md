# Sudoku Quest — Technical Architecture
**Version 2.0 | Offline-first mobile + personal sync backend + AdMob rewarded hints**

## 1. Architectural principles
1. Local-first gameplay: no API request is required to start, play, pause, or finish a puzzle.
2. Domain isolation: Sudoku engine is pure TypeScript and has no React Native, SQLite, or HTTP dependency.
3. Optional identity: anonymous guest identity is created locally; Google/Apple sign-in links it to a cloud account.
4. Backend authority for account-level entitlements and reward verification.
5. Event-driven sync: durable local outbox, idempotent server ingestion, explicit merge rules.
6. Minimal data collection and least privilege.

## 2. System context
```text
React Native / Expo App
 ├─ UI + Zustand
 ├─ Sudoku Domain Engine (pure TypeScript)
 ├─ Local SQLite
 │   ├─ active games / moves / notes
 │   ├─ player profile + progression cache
 │   ├─ hint entitlement cache
 │   └─ durable sync outbox
 ├─ Auth adapter (Google / Apple, optional)
 ├─ AdMob rewarded-ad adapter
 └─ Sync + API client
          │ HTTPS
          ▼
Node.js + Express + TypeScript API (modular monolith)
 ├─ Auth / account linking
 ├─ Player profile
 ├─ Sync ingestion + reconciliation
 ├─ Game history / statistics / achievements
 ├─ Hint entitlement service
 ├─ AdMob SSV verification endpoint
 └─ Privacy / account deletion
          │
          ▼
      PostgreSQL
```
AdMob servers call the backend SSV endpoint directly. The app's ad callback is not a trusted source of reward entitlement.

## 3. Mobile application layers
Suggested structure:
```text
mobile/
  app/                         # Expo Router routes
  src/
    app/                        # composition, providers, bootstrap
    domain/
      sudoku/                   # grid, solver, generator, difficulty
      gameplay/                 # rules, lives, completion, hint model
      progression/              # XP, achievements, streak rules
    features/
      onboarding/
      home/
      game/
      hints/
      statistics/
      achievements/
      settings/
      account/
    data/
      sqlite/
      repositories/
      migrations/
    services/
      auth/
      ads/
      sync/
      api/
      entitlement/
    state/                      # Zustand UI state
    shared/
```

### Mobile ownership
- Domain engine owns puzzle rules, validation, solution checks, and deterministic hint selection.
- SQLite owns active game state and durable local records.
- Repositories abstract local persistence and sync status.
- Sync service uploads immutable events and applies server acknowledgements.
- Entitlement service decides which hint paths are currently available based on local cache and server refresh.
- Ad adapter loads/shows rewarded ads and reports UX state only.
- UI must never award an ad hint directly from the SDK callback.

## 4. Backend structure
```text
backend/
  src/
    app.ts
    server.ts
    config/
    database/
      migrations/
      queries/
    modules/
      auth/
      players/
      sync/
      games/
      statistics/
      achievements/
      hints/
      ads/
      privacy/
    middleware/
      authentication/
      validation/
      rate-limit/
      error-handler/
    providers/
      google/
      apple/
      admob/
    shared/
      idempotency/
      clock/
      logging/
      errors/
```
Use modular monolith boundaries. Keep business logic in services and database access behind repositories. Do not create microservices for v1.

## 5. Identity and account linking
- First launch creates a cryptographically random local `guestId` (UUIDv4/UUIDv7) and persists it.
- Guest sessions do not require a backend account.
- Optional sign-in exchanges Google/Apple identity tokens with backend; backend validates issuer, audience, signature, expiry, nonce where applicable.
- Account stores provider subject identifiers; never store provider passwords.
- Link guest data using an authenticated, short-lived linking flow. Do not let a client claim arbitrary guest IDs without proof of possession.
- Define duplicate-account and already-linked-provider errors.
- Use short-lived access token and rotating refresh token. Store refresh token in iOS Keychain / Android Keystore-backed secure storage.
- Account deletion revokes sessions and deletes/anonymizes cloud data according to published retention policy.

## 6. Local storage and sync
### Local SQLite tables
`local_player`, `active_games`, `game_events`, `completed_games`, `statistics_cache`, `achievements_cache`, `hint_entitlement_cache`, `hint_usage_events`, `sync_outbox`, `sync_metadata`.

### Sync protocol
1. Transactionally save gameplay/result locally and append outbox event in same SQLite transaction.
2. Worker batches pending events by stable `eventId`.
3. API authenticates account or accepts scoped guest sync only if explicitly enabled.
4. Server validates event schema and ownership, stores event ID under unique constraint, and applies projection updates transactionally.
5. Server returns accepted/duplicate/rejected outcomes and a sync cursor/server version.
6. Client marks accepted/duplicate events acknowledged; rejected events remain inspectable and are not retried forever.
7. Backoff with jitter for network/5xx; do not retry permanent 4xx except after correction.

### Conflict rules
- Completed game summaries: append-only, unique by event ID/game ID; never overwrite another completed record.
- XP/reward grants: ledger entries, immutable and idempotent; totals are derived.
- Achievements: set-union by stable achievement ID; server validates unlock conditions where practical.
- Statistics: derive from accepted game events; avoid syncing mutable aggregate counters as the only truth.
- Profile/settings: field-level versioning; latest server version wins unless field has explicit merge semantics.
- Active in-progress game: local-only for v1; no cross-device simultaneous active-session merge.
- Guest merge: deduplicate by event ID, preserve append-only history, reconcile profile using explicit merge rules, never blindly sum already-aggregated counters.

## 7. Hint entitlement and AdMob flow
### Daily free hint
- Backend returns `{ entitlementDate, freeHintAvailable, nextResetAt, serverTime }`.
- One free hint per account per entitlement date.
- Mobile caches the response with fetch time and expiry; cache is not accepted indefinitely.
- Offline use is permitted only when cached entitlement confirms availability for the current entitlement date and the cache is within the configured validity window.
- On reconnect, client submits a `free_hint_used` event. Backend transactionally enforces uniqueness for `(playerId, entitlementDate, free_hint)` and resolves concurrent device claims.
- Guest mode uses a local anonymous ID and best-effort local daily ledger. It is not cross-device enforceable before account linking.

### Additional rewarded hint
1. Client requests a reward session from backend (authenticated account or scoped guest session).
2. Backend creates a high-entropy, one-time reward nonce and pending reward record, with expiry and expected ad unit / player association.
3. Client passes nonce or opaque custom data to AdMob SSV as supported by the SDK/provider integration.
4. Client displays ad. Client callback may show “Reward verification pending” but grants no hint.
5. AdMob SSV callback reaches backend. Verify Google's signature and key rotation using the current official verification procedure; validate package/app, ad unit, transaction/reward identifiers, timestamp, nonce/custom data, and expected reward.
6. In one DB transaction, mark reward verified and insert one immutable hint credit with unique provider transaction ID and unique nonce.
7. Client polls reward-session status or refreshes hint balance. Server-confirmed available credit unlocks a hint.
8. When hint is applied, consume one credit using an idempotent API command/event.

### Failure handling
- No-fill/load failure: no reward session credit; allow retry and preserve existing free hint.
- User closes early/no reward callback: no hint.
- SSV delayed: show pending; poll with bounded backoff.
- Invalid signature, expired nonce, mismatched ad unit, duplicate transaction: reject or mark duplicate safely; never issue another credit.
- SSV callback endpoint must be public HTTPS, rate-limited appropriately, observable, and robust to provider retries.
- Keep test ad units/test SSV separate from production.

## 8. API and security boundaries
- TLS only; version API under `/api/v1`.
- Validate all inputs with schema validation.
- Authenticate account endpoints; use scoped anonymous tokens only if guest cloud sync is deliberately enabled.
- Rate limit auth, reward-session creation, entitlement refresh, and sync.
- Use idempotency keys for mutating requests.
- Never accept client-submitted reward confirmation as authoritative.
- Never trust client device time for entitlement enforcement.
- Avoid logging access tokens, identity tokens, SSV query secrets, or unnecessary personal data.

## 9. Infrastructure
- One personal VPS/cloud VM is acceptable for initial deployment with Docker Compose, PostgreSQL, Nginx, TLS, backups, and monitoring.
- Keep database private on an internal network; only API/reverse proxy exposed.
- Automated encrypted backups and tested restore procedure.
- Separate development/staging/production app IDs, ad units, database credentials, and SSV config.
- Redis is optional for later caching/queues; PostgreSQL transactions and unique constraints are sufficient for initial reward/sync correctness.
- Add health/readiness endpoints, structured logs, error monitoring, uptime alerts, and DB migration automation.

## 10. Testing strategy
- Unit: Sudoku engine, hint selection, entitlement date, merge reducers, token validation.
- Integration: SQLite transaction/outbox, API sync idempotency, account linking, SSV signature validation, reward ledger, daily free-hint uniqueness.
- Failure: offline transitions, duplicate/reordered sync batches, delayed/duplicate SSV, no-fill, app termination after ad, token refresh race, device clock skew.
- E2E: guest game offline; guest-to-account link; second-device restore; free hint; rewarded hint verified; ad unavailable.
- Security: auth abuse, replay, nonce guessing, IDOR, rate limiting, deletion, log redaction.

## 11. Architecture decisions
- Keep local-first gameplay and engine as a hard boundary.
- Backend is for identity, sync, account data, and reward entitlements—not for each game move.
- PostgreSQL is canonical cloud store; SQLite is local operational store.
- Reward ledger is append-only and idempotent.
- Daily entitlement date/reset policy must be explicitly chosen before launch; use server time.
