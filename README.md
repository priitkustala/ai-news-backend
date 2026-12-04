# ai-news backend

The backend services of ai-news: they collect AI-specific news, process it and serve it to the iPhone app. The iPhone app is not in this repository; it lives in `ai-news-frontend`.

## Source bugs

With the dry run off, the last step of the ingest workflow, `file source bugs`, runs `node dist/cli.js file-source-bugs` on the run report the step ingest keeps: for each failed source it files one bug in priitkustala/ai-news, on board 1 in Backlog under #27, and files no second one while an open bug of that source exists; a run that failed as a whole files none (priitkustala/ai-news#222). The step needs the GitHub Actions secret `SOURCE_BUG_TOKEN` of this repository, set by the owner: a fine-grained token for the issues and board 1 of priitkustala/ai-news. While it is absent, the step prints the one line `file-source-bugs: skipped: the secret SOURCE_BUG_TOKEN is not set` and files nothing.
