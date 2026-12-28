---
inclusion: always
---
# Commit Rules

## When
- Commit after the requested change is complete and checks pass: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
- One commit per task or feature; no noisy intermediate commits.

## Message
- Conventional Commits: `type(scope): description`, lowercase description.
- Types: `feat`, `fix`, `refactor`, `chore`, `style`, `perf`, `docs`, `test`.
- Examples: `feat(credits): add reserve and refund functions`, `fix(crawler): recheck ip after redirect`.

## Staging
- Stage only files changed for this task with `git add <file>`. No `git add -A` and no `git add .`.
- Never stage `.env*` (except `.env.example`), `node_modules/`, `dist/`, `.wrangler/`, `.astro/`, debug logs.

## Push and deploy
- The remote URL is chosen by the user for this project. Never reuse the remote of another project. If no remote is set, ask.
- After build verification and commit, push with `git push origin main` once a remote exists.
- Deploy only when the user asks. If push or deploy is blocked, report it and give the exact command.
