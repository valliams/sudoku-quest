# Sudoku Quest — AI Coding-Agent Prompts
**Version 2.0 | Build in small, testable phases**

## Global instructions for the coding agent
You are implementing Sudoku Quest, a production-quality Android/iOS Sudoku app. Use React Native + Expo + TypeScript, Expo Router, SQLite, Zustand, and a pure TypeScript Sudoku engine. The backend is a Node.js + Express + TypeScript modular monolith with PostgreSQL.

Non-negotiable product rules:
- Guest play is the default; Google/Apple sign-in is optional.
- Core gameplay must work offline and must never wait for the backend.
- One free hint per server-defined day.
- Further hints require an AdMob rewarded ad whose SSV callback has been cryptographically verified by the backend.
- Never grant a rewarded hint from the client SDK's earned callback alone.
- If ad load/no-fill/failure/early close/verification failure occurs, do not grant a hint and do not consume the daily free hint.
- Three lives per game; third incorrect committed digit ends the run.
- Five difficulties: Easy, Medium, Hard, Expert, Master.
- SQLite stores active games and a durable sync outbox. PostgreSQL stores account-linked cloud records and reward ledger.
- Use stable UUID event IDs and idempotent APIs. Do not use last-write-wins for counters, rewards, or completed-game records.
- Do not introduce banner/interstitial ads, subscriptions, paid hints, multiplayer, or mandatory registration.

Before coding, inspect the repository, report current structure and dependencies, identify conflicts with this specification, and propose a safe implementation plan. Do not delete or rewrite working business logic without explaining why. Use strict TypeScript and tests.

## Prompt 1 — Repository audit and foundation
Audit the repository. Identify app entry points, navigation, state management, persistence, engine, test setup, environment handling, and build configuration. Propose the target module structure. Implement only foundational refactors that preserve current behaviour. Add lint/typecheck/test scripts and document commands. Do not start backend integration yet.

## Prompt 2 — Pure Sudoku domain engine
Implement the Sudoku engine in a standalone TypeScript module with no React Native, SQLite, network, or Zustand imports. Include grid types, validation, solver capped at two solutions, generator with uniqueness verification, five difficulty tiers based on solving techniques/scoring, deterministic seed support, and hint selection. Add comprehensive unit/property tests. Guarantee generated puzzles have exactly one solution; use bounded retries and explicit failure errors.

## Prompt 3 — Local gameplay and SQLite
Implement 9×9 board, notes, erase, undo/redo, pause/resume, timer, conflict highlighting, strict three-life system, completion/failure, and exact active-game restoration. Use SQLite migrations and transactional writes. Persist active state and immutable result events. Test process-restart recovery and ensure undo cannot restore lost lives or reverse mistakes.

## Prompt 4 — Guest identity and optional account linking
Implement a local random guest UUID at first launch. The app must remain usable without sign-in. Add optional Google and Apple sign-in. Backend must validate identity tokens; never trust client-submitted profile claims. Implement secure token storage, refresh-token rotation, logout, account deletion, and a proof-of-possession guest-link/merge flow. Guest progress must be preserved. Handle an identity already linked to another account without data loss. Do not create a mandatory sign-in wall.

## Prompt 5 — Backend foundation and cloud schema
Create a Node.js + Express + TypeScript modular monolith with PostgreSQL migrations. Implement modules for auth, players, sync, game history, statistics, achievements, hints, ad reward verification, and privacy. Add validation, structured errors, request IDs, rate limiting, health checks, and integration tests. Keep database private behind the API. Do not implement microservices or add Redis unless a measured need exists.

## Prompt 6 — Durable sync protocol
Implement SQLite transactional outbox and server idempotent event ingestion. Every event has stable UUID, type, schema version, client timestamp, and payload. Add batch upload, acknowledgements, cursor-based pull, exponential backoff with jitter, retry classification, and conflict reconciliation. Completed games and reward/XP ledger entries are append-only. Profile fields use explicit merge rules. Active in-progress game remains local-only in v1. Test duplicate, delayed, reordered, partial-failure, offline, and account-link merge cases.

## Prompt 7 — Daily free hint entitlement
Implement one free hint per canonical server-defined calendar day. Backend must return entitlement date, server time, next reset, and availability. Use server time, not device wall-clock. Cache a bounded-validity entitlement snapshot for offline free-hint use. When offline, allow only a valid cached unused entitlement; queue usage event and reconcile after reconnect. Backend enforces one claim per player/date transactionally. Document guest limitation: local anonymous guest entitlement is best-effort and cannot be robustly protected across reinstalls/devices before account linking.

## Prompt 8 — AdMob rewarded hints with SSV
Integrate AdMob rewarded ads for extra hints only. Build a state machine: available free hint / ad required / loading / showing / pending verification / reward available / unavailable / error. Before showing, request a server reward session with one-time nonce/custom data. Configure AdMob SSV. Implement backend callback with cryptographic signature verification and key rotation per current official Google docs. Validate ad unit, app identity, nonce, timestamp, reward type/amount, and unique transaction ID. Create one hint credit transactionally and idempotently. Client callback is UX only. Client polls server reward-session state; grant only after verified status. Add test-mode configuration and tests for duplicate callbacks, invalid signature, expired nonce, mismatched ad unit, no-fill, early close, delayed SSV, app termination, and retry. Never use production ad IDs in development.

## Prompt 9 — Hint application and reward ledger
Implement hint application as a separate domain command. Consume the daily free entitlement or one verified reward credit exactly once when the hint is applied. Do not consume an entitlement merely because an ad was viewed or a hint modal opened. Persist local usage event and sync it. Ensure idempotent consumption on server and local replay. Add tests for race conditions across two devices.

## Prompt 10 — Privacy, security, and store readiness
Review data inventory and all SDKs. Implement account deletion, session revocation, secure storage, TLS-only API, rate limits, authorization checks, log redaction, encrypted backups, and restore drills. Produce accurate Google Play Data safety and Apple privacy disclosures based on actual runtime behaviour. Include consent and age/region considerations required by current ad policies. Add accessibility, performance, offline, and physical-device test checklist. Do not claim compliance without validating current platform/provider requirements.

## Prompt 11 — Release validation
Run typecheck, lint, unit, integration, and E2E tests. Verify airplane-mode gameplay, guest play, optional account linking, cross-device restore, daily free hint, verified rewarded hint, no-fill behaviour, duplicate SSV, sync retry, deletion, and three-life failure. Build Android and iOS release candidates with separate production credentials and ad units. Produce release notes and known-issues report.
