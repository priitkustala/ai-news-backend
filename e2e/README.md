# e2e — outside-in scenarios for this surface

End-user scenarios that drive the running app from the outside, on localhost, with
synthetic data. Run them with the shared skill `outside-in-e2e-testing`.

## Start, seed, sign in (fill these in; never guess them)

Filled by the environment bootstrap story (priitkustala/ai-news#40) with the real commands and ports (LOCKED specification, section Local test environment, SHA-256 d32043642ac985b907e6ccb80e8d1fc4868ae3c526c2453ccace6517a3dac890). "Box" is the backend dev container at the repository root; the stack is started on the host (the box has no container engine). The full table is in `../AGENTS.md`, Build, Test, Run.

| Step | Command | Address |
|---|---|---|
| Start the app locally | host: `docker compose -p ai-news-backend_devcontainer -f .devcontainer/docker-compose.yml -f .devcontainer/docker-compose.override.yml up -d --wait ai-news-db ai-news-auth ai-news-rest ai-news-api ai-news-feeds ai-news-commands`; then box: `node dist/cli.js migrate` | `http://ai-news-api:8000` (Data API `/rest/v1`, Supabase Auth `/auth/v1`); fixture feeds `http://ai-news-feeds:8081`; PostgreSQL `ai-news-db:5432` on the compose network only |
| Seed synthetic data | box: `node dist/cli.js seed <fixture-set> <run-marker>` | |
| Development-only sign-in | box: `node dist/cli.js sign-in owner` (or `second-user`); prints `{"access_token": ...}` | |

The rows above are the repository folder form. A story's own instance (priitkustala/ai-news#65), the
separate clone `<folder>` = `ai-news-backend-<key>` with its own stack and pair network
`<folder>-local`, uses the same commands in its own box at `/workspaces/<folder>`; only the stack
commands on the host change (first start, keys in the memory folder and removal: `../AGENTS.md`, Build, Test, Run,
A story's own instance). `<icompose>` stands for, from `<folder>` on the host,
`AI_NEWS_NETWORK=<folder>-local docker compose -p <folder>_devcontainer -f .devcontainer/docker-compose.yml -f .devcontainer/docker-compose.override.yml`.

| Step | Command | Address |
|---|---|---|
| Start the app locally (instance) | host: `AI_NEWS_NETWORK=<folder>-local sandbox` from `<folder>` (or `<icompose> up -d --wait ai-news-db ai-news-auth ai-news-rest ai-news-api ai-news-feeds ai-news-commands`); then box: `node dist/cli.js migrate`. A start before `keys` stands on the `start:` line until keys and the first-start step have run | the same names as above, reachable only on that instance's own networks: `http://ai-news-api:8000`, `http://ai-news-feeds:8081`, `ai-news-db:5432` |
| Seed synthetic data (instance) | box of `<folder>`: `node dist/cli.js seed <fixture-set> <run-marker>` | |
| Development-only sign-in (instance) | box of `<folder>`: `node dist/cli.js sign-in owner` (or `second-user`) | |

Every seed sets the run clock of the debrief settings (`node dist/cli.js edition-settings` prints the row; priitkustala/ai-news#304), so the scenarios run at any hour.

## Variables the scenarios read

`node dist/cli.js keys` (run once in the backend box, from the repository root) writes them into
`local.env` in the memory folder `AI_NEWS_SECRETS_DIR`; `e2e/playwright.config.ts` loads that file, then a
`.env.local` of a checkout not yet moved, and a value set in the environment wins
(priitkustala/ai-news#40, #92).

| Name | Value |
|---|---|
| `E2E_DATA_URL` | `http://ai-news-api:8000/rest/v1` (the local Supabase interface's Data API, through the gateway) |
| `E2E_PUBLISHABLE_KEY` | the local publishable key: the value `node dist/cli.js keys` wrote into `local.env` (never the hosted project's, never committed) |
| `E2E_BACKEND_COMMAND` | `node /workspaces/ai-news-backend/dist/cli.js` (built by `npm run build`; in an instance `node /workspaces/<folder>/dist/cli.js`, as `keys` writes it there) |
| `E2E_FIXTURE_FEED_URL` | `http://ai-news-feeds:8081/feeds/techcrunch-ai.xml` (the fixture feed server) |
| `E2E_OD08` | `push` (OD-08 decided: push) |
| `E2E_RUN_TIME_ZONE` | `UTC` (a test variable; OD-09 stays open) |

## Run

```
npm ci                               # once; installs the pinned test runner from package-lock.json
npx playwright install webkit        # once per machine; ask before installing
npx playwright test --grep "@story-<n>"      # scoped
npx playwright test                           # full suite
```

## Conventions

- One scenario per runnable observation row of the sprint 02 coverage matrix, in
  `tests/<journey>/<key>-<ac>-<suffix>-<short-name>.spec.ts` (rule and examples in
  `tests/README-testids.md`, section File names).
- Tags on every scenario: `@journey-<name>`, exactly one surface tag (`@surface-app`,
  `@surface-job` or `@surface-data`; `@surface-api` is kept for the scaffold's
  predicate), and `@story-<n>` or `@bug-<n>`. `@surface-app` runs in the `iphone`
  project; `@surface-job` and `@surface-data` run in the `api` project, without a browser.
- The variables the helpers in `support/` read (`E2E_BACKEND_COMMAND`, `E2E_DATA_URL`,
  `E2E_PUBLISHABLE_KEY`, `E2E_RUN_TIME_ZONE` and the others) are listed in
  `tests/README-testids.md`; #40 writes their values here.
- Elements are found by `data-testid` only. Waits are assertions, never fixed sleeps.
- No `.only`, `.skip` or `.fixme`. A scenario is never weakened, skipped or deleted to
  get a pass.

## Journeys and their tags

| Journey | Tag | Covers |
|---|---|---|
| access | `@journey-access` | Every read and write of the exposed schema needs the owner's sign-in; no secret leaves its store. Rows here: AC-20a, AC-20b, AC-20c, AC-20d. |
| bookmark | `@journey-bookmark` | The owner bookmarks and unbookmarks items and hears the status change. Rows here: AC-15c, AC-15d. |
| bootstrap | `@journey-bootstrap` | The local environment starts with seeded synthetic data (the #40 bootstrap checks). Rows here: 40a, 40b, 40c, 40d, 40e, 40g. |
| edition | `@journey-edition` | The dated Daily debrief editions: what a guest and the owner read, who writes and approves, the job's draft, and the settings row of the debrief day the scenarios read their dates, hours and word limit from (`support/edition-settings.ts`). Rows here: 213-AC-1a to 213-AC-5a, 301-AC-8a, 301-DD-03a, 301-DD-08a, 301-DD-08b, 301-DD-09a, 301-DD-10a, 301-DD-10b, 301-DD-11a, 301-DD-12a, 301-DD-12b, 301-DD-20a, 302-AC-2a, 302-AC-2b, 302-DD-01a, 302-DD-02a, 302-DD-04a, 302-DD-04b, 304-AS-1a, 304-AS-3a, 304-CFG-0. |
| filter-category | `@journey-filter-category` | The owner reads the category list with counts and narrows the feed to one category. Rows here: AC-06. |
| ingest | `@journey-ingest` | A daily ingestion run collects, processes, stores and retains items through the job command. Rows here: AC-01a, AC-01b, AC-01c, AC-02a, AC-02b, AC-03c, AC-03d, AC-03e, AC-04, AC-05, AC-07a, AC-07b, AC-22a, AC-22b, AC-22c, AC-26c, AC-27a, AC-27c, AC-28c, AC-28d. |
| measure | `@journey-measure` | The feed-quality measurement script runs on the frozen validation sample, or with `--sample-dir` on a sample folder no repository tracks, and reports each metric; `draw-sample` draws such a folder with its labelling table (#75: every row writes only into a fresh folder under the system's temporary folder, on synthetic feeds of the fixture feed server). Rows here: AC-25, AC-2a, AC-2b, AC-2c, AC-2d, AC-2e, AC-3a, AC-3b, AC-4a. |
| push | `@journey-push` | One push notification per run date reaches the owner's subscription, and a rerun sends none. Rows here: B-14. |
| read-feed | `@journey-read-feed` | The owner opens and reads the headline feed and its states (last-updated, Stale, Error). Rows here: AC-08, AC-21a. |
