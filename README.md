# ai-news backend

The backend services of ai-news: they collect AI-specific news, process it and serve it to the iPhone app. The iPhone app is not in this repository; it lives in `ai-news-frontend`.

## How to add a source

A source is one row in `config/sources.json`, in the list under the key `sources`; no code changes (priitkustala/ai-news-backend#68). The fields of a row:

- `id`: lower-case letters, digits and hyphens, unique in the list.
- `name`: the name the app shows.
- `feed_url`: the address the job fetches.
- `source_type`: one of the four kinds `feed` (an RSS or Atom feed), `page` (a news page read for its dated posts), `reddit` (a Reddit community's listing; every post counts as AI news by its kind) and `hackernews` (the 30 top stories of the Hacker News API, read from its top-stories list; only stories with a link come in).
- `display_policy`: `title-link` (the title and the link) or `feed-summary` (the summary as well).
- `default_categories`: a list of the categories `releases`, `research`, `policy`, `business` and `other`.
- `source_weight`: a positive number.
- `runner` (optional): `cloud` (the scheduled cloud job; the default when absent) or `laptop`.
- `ai_only` (optional): `true` marks an AI-only source, where every post counts as AI news. `false` or no `ai_only` means a general source, where only titles with an AI keyword count (a `reddit` source is AI-only by its kind, as before). A present value that is not `true` or `false` is refused before any connection.
- `content_review` (optional): `true` marks a community source, whose stories the feed shows only while they hold a summary the app wrote from the article page itself (not one from the title and feed text, marked `[...]`, and not none); for such a source the summary step also asks the model to answer NONE for a page that is not AI news. `false` or no `content_review` shows every story as before. It is `true` for `hacker-news` and `lobsters-ai`. A present value that is not `true` or `false` is refused before any connection.

After the owner merges the pull request with the new row, the owner starts the workflow deploy database by hand in Actions on main of the private job repository priitkustala/ai-news-laptop-ingest: it applies the pending migrations and then loads the list. A new kind of source is code and comes as its own item.

## Source bugs

With the dry run off, the last step of the ingest workflow, `file source bugs`, runs `node dist/cli.js file-source-bugs` on the run report the step ingest keeps: for each failed source it files one bug in priitkustala/ai-news, on board 1 in Backlog under #27, and files no second one while an open bug of that source exists; a run that failed as a whole files none (priitkustala/ai-news#222). The step needs the GitHub Actions secret `SOURCE_BUG_TOKEN` of this repository, set by the owner: a fine-grained token for the issues and board 1 of priitkustala/ai-news. While it is absent, the step prints the one line `file-source-bugs: skipped: the secret SOURCE_BUG_TOKEN is not set` and files nothing.

## Weekly backup

The workflow `backup database` runs in the private job repository priitkustala/ai-news-laptop-ingest on Mondays at 03:00 UTC by itself and when the owner starts it by hand (no approval step, runs of its main only), as the backup reading role of migration 0023 (priitkustala/ai-news#247, priitkustala/ai-news#277). Its first step after the checkout prints `write rights: N` and stops the run unless N is 0. The owner runs the statement below once in the SQL editor of the hosted database, with `<password>` replaced; the password is kept in the owner password manager and the address in a repository secret of the private job repository, named in its README, never in a file.

```
alter role backup_reader login password '<password>';
```

## Restore rehearsal

The weekly workflow `backup database` of the private job repository priitkustala/ai-news-laptop-ingest (priitkustala/ai-news-backend#72, priitkustala/ai-news#277) keeps each backup as the artifact `database-dump-<run id>` for 30 days, encrypted to the owner key. This rehearsal proves once that such a backup can be read back. The owner does it once, by hand, never an agent. Never restore into staging, and never into the local stack of a working copy: only into the throwaway container below. The private key lives in the owner password manager. Nothing printed here is pasted anywhere except the two counts of step 6.

Paste one block at a time, and answer what it asks before you paste the next.

The commands are for Git Bash on the owner laptop, with Docker, gh and gpg. `<run id>` is the id of the backup run to restore.

1. Download the artifact of the backup run into a new empty folder:

   ```
   mkdir restore-rehearsal && cd restore-rehearsal
   gh run download <run id> --repo priitkustala/ai-news-laptop-ingest --name database-dump-<run id>
   ls
   ```

2. Make a throwaway GnuPG home in that folder, import the private key into it (paste it from the owner password manager straight into the import, never into a file), and decrypt the backup into `database-dump.sql`:

   ```
   mkdir gnupg
   chmod 700 gnupg
   ```

   The import waits for the key: paste the key, then press Ctrl+D.

   ```
   gpg --homedir ./gnupg --import
   ```

   ```
   gpg --homedir ./gnupg --output database-dump.sql --decrypt database-dump-<run id>.gpg
   ```

3. Start a throwaway container from the same pinned image as the service `ai-news-db` of `.devcontainer/docker-compose.override.yml`, named `restore-rehearsal`, with no published port, no volume and no network of the stack. Type a throwaway password at the prompt, never a real secret. Then repeat the readiness check until it answers `accepting connections`:

   ```
   export MSYS_NO_PATHCONV=1
   ```

   ```
   read -rs -p 'Throwaway password: ' REHEARSAL_PASSWORD; echo
   ```

   ```
   docker run -d --name restore-rehearsal -e POSTGRES_PASSWORD="$REHEARSAL_PASSWORD" -e POSTGRES_HOST=/var/run/postgresql -e POSTGRES_DB=postgres supabase/postgres:17.11.0.003@sha256:7374d196da7e301512cc5329e18040e0f7bb856287b323777cdadecccbc6c7e4 postgres -c config_file=/etc/postgresql/postgresql.conf
   ```

   ```
   docker exec restore-rehearsal pg_isready -U postgres -h localhost
   ```

4. Create the two roles the migrations create and the backup grants to that the image does not carry (`anon` and `authenticated` come with the image), in the form the migrations use:

   ```
   docker exec -e PGPASSWORD="$REHEARSAL_PASSWORD" restore-rehearsal psql -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -c 'create role ingest_job nologin noinherit' -c 'create role backup_reader nologin noinherit bypassrls'
   ```

5. Restore the backup. It must end without an error line. The image already has the schema `public`, so the one line of the dump that creates it is dropped; any other error still stops the restore:

   ```
   grep -v '^CREATE SCHEMA public;$' database-dump.sql | docker exec -i -e PGPASSWORD="$REHEARSAL_PASSWORD" restore-rehearsal psql -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1
   ```

6. Print the two counts. Both must be above 0. Write only these two numbers on priitkustala/ai-news-backend#72, in a comment starting `#answer`:

   ```
   docker exec -e PGPASSWORD="$REHEARSAL_PASSWORD" restore-rehearsal psql -U supabase_admin -h localhost -d postgres -XAtc 'select count(*) from public.items'
   docker exec -e PGPASSWORD="$REHEARSAL_PASSWORD" restore-rehearsal psql -U supabase_admin -h localhost -d postgres -XAtc 'select count(*) from app_private.sources'
   ```

7. Clean up: remove the container, then the decrypted file, the encrypted file and the throwaway GnuPG home with the folder, and check that they are gone:

   ```
   docker rm -f -v restore-rehearsal
   unset REHEARSAL_PASSWORD
   cd ..
   rm -rf restore-rehearsal
   ls restore-rehearsal
   docker ps -a --filter name=restore-rehearsal
   ```

   `ls` answers that `restore-rehearsal` does not exist, and `docker ps` lists no container.

## Licence

Copyright 2026 KTech Consulting OÜ. This code is published under the PolyForm Strict License 1.0.0 (see LICENSE). You may read it and use it for non-commercial purposes only. You may not change it, share it or use it commercially. Every other use, commercial use included, needs a licence from the copyright holder. Licence requests: priitkustala@hotmail.com.
