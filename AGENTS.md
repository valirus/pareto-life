# pareto-life — Project Rules
- Cost invariant: $0 incremental. Never embed paid APIs or secrets.
- Use smallest relevant skills: software-product-pack, fastapi-backend, react-nextjs, postgres-engineering, data-pack, product-ui-ux, security-review, verification-before-completion.
- Hard security: SECRET_KEY must come from env (raise RuntimeError if APP_ENV=production and missing/weak). Every DB query MUST filter by current_user.id.
- Separation of concerns: LLM NEVER computes schedule hours. Deterministic Python solvers compute Pareto frontiers, 14-day schedules, and sacrifice diffs.
- Migrations: Use Alembic from the start.
- Frontend verification: npm ci/build, npx tsc --noEmit, Playwright checks at 1440x900 and 390x844 with 0 console errors.
- Commit cleanly after each passing phase.
