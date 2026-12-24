# Sudoku Quest — Updated Documentation Pack (v2.0)

This pack reflects the confirmed decisions:
- Guest mode by default; optional Google/Apple sign-in.
- Personal backend for cloud sync/backup, game history, statistics, achievements, and hint/ad reward records.
- Local-first gameplay and SQLite active-game persistence.
- One free hint per server-defined day; additional hints require AdMob rewarded ads with backend SSV verification.
- No mandatory account, no banner/interstitial ads, no paid hints, and no backend dependency for ordinary gameplay.

## Files
- `sudoku_quest_prd.docx` — editable Product Requirements Document.
- `sudoku_quest_prd.md` — Markdown PRD source.
- `sudoku_quest_architecture.md` — mobile/backend architecture and sync/reward flows.
- `sudoku_quest_database_schema.md` — SQLite and PostgreSQL logical schema.
- `sudoku_quest_api_specification.md` — REST API contract.
- `sudoku_quest_ai_agent_prompts.md` — phased coding-agent prompts.

## Important implementation note
Choose and document the daily entitlement timezone/reset policy before production. Recommended simple default is UTC midnight. For signed-in users, the backend is authoritative. Offline guest entitlement is best-effort and cannot be robustly protected across reinstall or multiple devices. Rewarded-ad hints must only be granted after cryptographic AdMob SSV verification, not from a client callback.

## Suggested implementation order
1. Repository audit and pure TypeScript Sudoku engine.
2. Local SQLite gameplay and offline-first UX.
3. Backend auth/account linking and PostgreSQL schema.
4. Durable sync and guest merge.
5. Daily free hint entitlement.
6. AdMob rewarded ads + SSV verification.
7. Security, privacy, testing, and store release.
