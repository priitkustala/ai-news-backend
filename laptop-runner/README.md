# The laptop runner of the ingest

This folder holds one Docker container for the laptop of the owner. The container is a GitHub Actions runner. It runs
the workflow ingest-laptop, which collects the news of the two sources marked runner laptop: eu-ai-act-newsletter and
import-ai. Their sites refuse the cloud runner of GitHub, so the laptop fetches them instead. The steps are the same as
in the cloud ingest. Run every command below from the repository folder.

## Part 1: Set up once

First the protection. This repository is public. Before you register the runner, open Settings, Actions, General on
GitHub. Choose the option that requires approval for all external contributors, and save. Never approve a run of an
outside change that asks for the label laptop-ingest.

Then register the runner:

1. On GitHub, open Settings, Actions, Runners, and choose New self-hosted runner, then Linux.
2. The page shows a command with the word token in it. Copy only the code after the word token. The code is valid for
   one hour.
3. Run this command:

```
docker compose -f laptop-runner/docker-compose.yml run --rm laptop-runner ./config.sh --url https://github.com/priitkustala/ai-news-backend --name laptop-ingest --labels laptop-ingest --work _work
```

4. Paste the code when the command asks for it. The code is not shown while you paste. Press Enter at any other
   question.
5. Start the runner:

```
docker compose -f laptop-runner/docker-compose.yml up -d
```

6. The page Runners on GitHub now shows laptop-ingest as idle.

Never write the code into a file or into the command. The secrets of the job stay GitHub Actions secrets. They reach the
container only while a run lasts. Only the registration of the runner stays on the laptop, in the volume of the
container.

## Part 2: When the laptop is off

The job waits. It starts when the laptop and Docker Desktop are up again. A job that waits more than 24 hours fails, and
the job of the next day takes over. Set Docker Desktop to start when you sign in. GitHub can also start a scheduled job
some hours late.

## Part 3: Where to read a run

Read the run log on GitHub under Actions, ingest-laptop.

Read the log of the container with this command:

```
docker compose -f laptop-runner/docker-compose.yml logs --tail 50
```

A healthy run logs a line like ingest: run date 2026-12-16, runner laptop, 2 enabled sources, with the date of its own
day. Its report says completed.

## Part 4: Remove or renew the runner

Stop the container and delete its volume:

```
docker compose -f laptop-runner/docker-compose.yml down -v
```

Then remove the runner laptop-ingest on the page Runners on GitHub.

The runner updates itself. The version in the compose file is only its first version. A new version in that file takes
effect only after this removal and a new registration as in part 1.
