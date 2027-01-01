# Sudoku Quest — API Specification
**Version 2.0 | REST JSON | Base path `/api/v1`**

## 1. Conventions
- HTTPS only; JSON request/response bodies.
- UUID identifiers; timestamps are ISO-8601 UTC.
- Standard error shape:
```json
{
  "error": {
    "code": "HINT_ALREADY_CLAIMED",
    "message": "The daily free hint has already been used.",
    "requestId": "..."
  }
}
```
- Authenticated endpoints use `Authorization: Bearer <access_token>`.
- Mutating endpoints accept `Idempotency-Key` where applicable.
- API must not trust client time or client ad-completion claims.
- Pagination uses opaque cursors.

## 2. Authentication and optional accounts
### `POST /auth/{provider}/exchange`
Exchange a Google or Apple identity token for Sudoku Quest session tokens. Backend validates provider token (issuer, audience, signature, expiry, nonce as applicable).
Request:
```json
{ "identityToken": "...", "nonce": "...", "guestId": "optional-uuid" }
```
Response:
```json
{
  "player": { "id": "uuid", "accountLinked": true },
  "accessToken": "...",
  "refreshToken": "...",
  "expiresIn": 900
}
```
If `guestId` is supplied, backend must execute a verified guest-link/merge workflow; it must not blindly trust an arbitrary ID.

### `POST /auth/refresh`
Rotate refresh token. Old token becomes invalid.
### `POST /auth/logout`
Revoke current refresh session.
### `DELETE /me`
Request account deletion; revoke sessions and process deletion/anonymization under published policy.
### `GET /me`
Return minimal player profile and account-link status.

Guest play is local-first and does not require backend registration. If cloud sync for anonymous guests is later enabled, introduce a scoped anonymous credential with proof-of-possession and rate limits; do not expose arbitrary guest IDs as authorization.

## 3. Player profile and sync
### `GET /me/sync`
Return current sync cursor and supported server version metadata.

### `POST /sync/events`
Upload a batch of immutable events.
Request:
```json
{
  "events": [
    {
      "eventId": "uuid",
      "eventType": "game_completed",
      "schemaVersion": 1,
      "clientCreatedAt": "2026-12-20T10:00:00Z",
      "payload": {
        "gameId": "uuid",
        "puzzleId": "daily-2026-12-20-v1",
        "difficulty": "medium",
        "outcome": "completed",
        "durationSeconds": 840,
        "mistakes": 1,
        "hintsUsed": 2
      }
    }
  ],
  "cursor": "optional-opaque-cursor"
}
```
Response:
```json
{
  "results": [
    { "eventId": "uuid", "status": "accepted" }
  ],
  "nextCursor": "opaque-cursor",
  "serverTime": "2026-12-20T10:00:01Z"
}
```
Statuses: `accepted`, `duplicate`, `rejected`. Server validates ownership, schema, allowed event types, bounds, and account state. Repeated event IDs must not reapply projections or rewards.

### `GET /sync/changes?cursor=...`
Fetch changes since cursor: profile version, progression ledger, game summaries, achievements, and entitlement metadata. Do not sync active in-progress game state in v1.

### `POST /me/guest-link`
Optional explicit linking endpoint if provider exchange and merge are separated. Requires authenticated player plus proof of possession of local guest identity. Merge is idempotent and returns merge summary/conflicts.

## 4. Daily free hint
### `GET /hints/entitlement`
Authenticated endpoint for signed-in accounts.
Response:
```json
{
  "entitlementDate": "2026-12-20",
  "freeHintAvailable": true,
  "nextResetAt": "2026-12-21T00:00:00Z",
  "serverTime": "2026-12-20T10:00:00Z",
  "policy": "UTC"
}
```
### `POST /hints/free/claim`
Atomically claim the daily free hint. Idempotency key required.
Request:
```json
{ "entitlementDate": "2026-12-20", "usageEventId": "uuid", "gameId": "uuid" }
```
Server derives current entitlement date itself; supplied date is advisory and must match server policy. Response:
```json
{ "claimed": true, "entitlementDate": "2026-12-20", "usageEventId": "uuid" }
```
If already claimed, return `409 HINT_ALREADY_CLAIMED` with current entitlement state. For offline use, client may apply a valid cached free entitlement and later sync usage; server resolves concurrent claims deterministically. Do not allow the API to retroactively grant multiple free hints.

## 5. Rewarded ad hint
### `POST /ads/reward-sessions`
Create one pending reward session. Requires authenticated player or a scoped guest session. Rate-limited.
Request:
```json
{ "adUnitId": "configured-ad-unit-id", "platform": "ios" }
```
Response:
```json
{
  "rewardSessionId": "uuid",
  "customData": "opaque-one-time-value",
  "expiresAt": "2026-12-20T10:05:00Z",
  "status": "pending"
}
```
The returned opaque value is passed through the AdMob SSV custom-data mechanism where supported. It must not expose raw player IDs or secrets.

### `GET /ads/reward-sessions/{id}`
Return current state:
```json
{
  "rewardSessionId": "uuid",
  "status": "pending",
  "hintAvailable": false,
  "retryAfterSeconds": 3
}
```
When verified, return `status: "verified"` and `hintAvailable: true`.

### AdMob SSV callback — `GET /ads/admob/ssv`
Public provider callback endpoint. Verify signature using Google's documented procedure and key rotation. Validate app/package, ad unit, custom data/nonce, timestamp, reward amount/type, and unique provider transaction ID. Must be idempotent. Do not accept a client-originated request as proof of reward. Respond according to provider requirements and log only redacted metadata.

### `POST /hints/credits/{creditId}/consume`
Consume one verified reward credit when a hint is applied.
Request:
```json
{ "usageEventId": "uuid", "gameId": "uuid" }
```
Use transaction + unique constraints; duplicate request returns the original successful result and never consumes another credit.

## 6. Statistics and achievements
### `GET /me/statistics`
Return server-derived statistics from accepted game events.
### `GET /me/achievements`
Return unlocked achievement IDs and progress.
### `GET /me/history?cursor=...`
Return paginated completed game summaries.
Client may optimistically update local views; server response reconciles cloud state.

## 7. Daily challenge metadata
### `GET /challenges/daily`
Return canonical challenge date, puzzle ID, generator version, difficulty, and seed or signed challenge descriptor. If puzzle generation remains client-side, return deterministic seed/metadata only. Do not require this endpoint to play a normal puzzle.

## 8. Security, rate limits, and operational requirements
- Verify Google/Apple identity tokens server-side.
- Rotate refresh tokens; store only token hashes.
- SSV endpoint verifies signature cryptographically and supports key rotation.
- One-time reward nonce, short expiry, unique transaction ID, and unique reward session.
- Rate limit reward-session creation, entitlement refresh, auth, sync, and account deletion.
- Enforce ownership on every player-scoped ID.
- Validate payload size, event schema version, timestamps, and numeric bounds.
- Use idempotency keys for reward-session creation/claim/consume where applicable.
- Do not log credentials, raw identity tokens, full SSV URLs, or personal data not needed for diagnosis.
- Document retention and deletion semantics.

## Leaderboards and coupons
All require authentication, and all but the voucher code answer with the resulting overview: `{ joined, nickname, weekly, region, monthly, coupons, voucherPrizes, serverTime }`. A board is `{ startsAt, endsAt, playerCount, entries: [{ rank, nickname, trophies, isMe }] }` with the first 100 players, plus the caller if ranked lower.

| Endpoint | Purpose |
| --- | --- |
| `GET /leaderboards` | Overview; places a participant in this week's group |
| `POST /leaderboards/membership` | Join |
| `DELETE /leaderboards/membership` | Leave and delete the shared district |
| `POST /leaderboards/nickname` | Generate a new nickname |
| `PUT /leaderboards/region` | `{ "latitude": 13.08, "longitude": 80.27 }` — join the district leaderboard. Errors: `REGION_NOT_SUPPORTED`, `REGION_LOCKED` |
| `DELETE /leaderboards/region` | Stop sharing and delete the district |
| `POST /coupons/:id/redeem` | Turn a hint coupon into hint credits; idempotent |
| `POST /coupons/:id/voucher` | `{ brand, value, code, pin, expiresOn }` of an approved voucher |

`409 LEADERBOARD_NOT_JOINED` is returned for changes before joining. `GET /hints/entitlement` also returns `credits: [{ id, grantedAt }]`, the unused extra hints.
