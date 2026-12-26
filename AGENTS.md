# AGENTS.md

НЕЛЬЗЯ ИСПОЛЬЗОВАТЬ `task upload:db`! ЭТО ДЕЛАЕТ ТОЛЬКО ПОЛЬЗОВАТЕЛЬ!

Guidance for AI agents working in this repository.
Project documentation lives in `README.md` — do not duplicate it here.

## Repository notes

- There is **no HTTP server** — the app boots via
  `NestFactory.createApplicationContext` in `src/main.ts`.
- Legacy v1 bot lives in `v1/` (reference only; do not extend unless asked).
- `scripts/import-v1-db.ts` — one-off lowdb import
  (`task migration:import-v1-db`).
- Test helpers in `test/helpers/`; co-locate specs as `*.spec.ts`.

## Verification, testing and TDD

- Any code change must pass three stages: `task lint`, `pnpm run build`
  and targeted automated tests (`pnpm exec vitest run <spec>`).
- If the functionality under test has no automated test, propose and
  write one.
- Prefer automated tests over manual testing. Contract/interface checks
  and hypothesis validation must be automated.
- Bug fix = TDD: first write a test, confirm it fails, then fix, then
  confirm it passes. Do not write the fix first.
- Before making changes, run the existing test suite to fix the baseline.
  Then make the targeted tests pass, and ensure previously passing tests
  still pass.
- Do not use a browser unless explicitly requested by the user.

## Planning and branches

- For anything beyond a small fix, make a detailed plan first. Plan
  integration, writing and running automated tests as mandatory steps.
- Propose a branch matching the task type:
  `feat/<name>` — new feature, `refactoring/<name>` — refactor,
  `fix/<datetime>-<bugname>` — bug fix.

## Scale and stabilization

- Minimize the diff: do not touch code unrelated to the task, do not add
  comments to other people's or untouched code.
- Document substantial changes in the plan (or a task file). Update
  `README.md` only when the user asks.

## Architecture and SOLID

- Single Responsibility: one responsibility per module.
- Isolate side effects: I/O (Discord API, database, filesystem) at
  module boundaries; keep pure business logic independent of them.
- Loose coupling: depend on abstractions so behavior can be mocked in
  tests.
- Layered architecture: a layer may interact only with the adjacent
  lower layer; direct calls bypassing intermediate layers (e.g. a
  Discord adapter calling the database driver directly) are forbidden.
  Low-level I/O (Discord API, TypeORM driver) stays encapsulated behind
  the service/abstraction layer; the rest of the app works with domain
  concepts.
- No workarounds for upstream API quirks (discord.js, Discord API,
  TypeORM): flag the problem to the user and propose a fix in our code
  instead of writing adapter hacks around it.

## Clean code

- Fields and functions are `private` unless the design requires
  otherwise; changing visibility to `public` requires user approval.
- No magic values: extract repeated or meaningful values into `const`
  or enums; leave unique self-documenting values inline.
- Use enums instead of booleans as function arguments.
- Function names under 30 characters.
- Reduce nesting: early `return`, `continue` instead of nested `if`s.
- Blank lines between logical blocks; always use `{}` for conditionals,
  even single-line `if`s.
- Short, concise comments explaining *what* a block does and *why*.

## Communication

- Be laconic and objective: only cold, hard facts. No superlatives,
  praise, or validation of the user's beliefs. Disagree when necessary.

## Commits

- No force-push, amending commits, or committing without user request.
- Commit message rules:
  1. Separate the subject from the body with one blank line.
  2. Subject line ≤ 50 characters (72 is a hard limit).
  3. Capitalize the first letter of the subject.
  4. No period at the end of the subject.
  5. Imperative mood in the subject ("Fix bug", "Add feature", not
     "Fixed" / "Adds"): it must grammatically continue
     *"If applied, this commit will [subject]"*.
  6. Wrap body lines manually at 72 characters.
  7. The body explains **what** and **why**, not **how** (the code shows
     how).

## Environment

- Local environment: `.env` (copy from `.env.example`).
- New environment variables must be documented in `.env.example`.

## Code conventions

- **Minimal diffs**: match existing naming, Nest `@Injectable()`,
  one concern per file.
- **Errors to users** (Discord): generic `"Произошла ошибка"` via
  [`replyWithUserError`](src/platforms/discord/discord-interaction.util.ts);
  log details server-side.
- **No `synchronize: true`** — always add a migration in
  `src/database/migrations/` and register it in
  [`database.module.ts`](src/database/database.module.ts).
- **Do not commit** `.env`, tokens, or SQLite DB files.
- **Do not edit** plan files in `.cursor/plans/` unless the user asks.
- Use **Vitest** (not Jest).
