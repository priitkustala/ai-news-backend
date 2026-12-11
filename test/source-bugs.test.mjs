// A failing news source files its own bug (priitkustala/ai-news#222, AC-1 to AC-4; the approved
// settlement 165 of 2026-12-04): the command file-source-bugs reads the run report the step ingest
// keeps, and for each failed source files one bug in priitkustala/ai-news unless an open one names
// that source, links it under #27 and puts it on board 1 in Backlog. GitHub is a fake server on
// 127.0.0.1 inside this test process that records every request; the command gets an environment of
// its own that points at it, so no test reaches the real API, and no test writes a file.
// Runs after npm run build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = path.join(root, 'test', 'fixtures', 'source-bugs');

const ISSUES = '/repos/priitkustala/ai-news/issues';
const SUB_ISSUES = '/repos/priitkustala/ai-news/issues/27/sub_issues';
const TOKEN = 'fake-token-for-tests';
const SKIPPED = 'file-source-bugs: skipped: the secret SOURCE_BUG_TOKEN is not set';

// The fixture's path, once it exists and parses as JSON (code-quality rule 4).
function fixture(name) {
  const file = path.join(fixtures, name);
  assert.ok(fs.existsSync(file), `the fixture ${name} exists`);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(file, 'utf8')), `the fixture ${name} parses`);
  return file;
}

// A request's body, read whole and parsed when there is one.
async function readBody(request) {
  let text = '';
  for await (const chunk of request) text += chunk;
  return text === '' ? null : JSON.parse(text);
}

// Board 1 with its Status field, the answer of the board query.
const BOARD_ANSWER = {
  data: {
    user: {
      projectV2: {
        id: 'PVT_fake1',
        field: {
          id: 'PVTSSF_fakeStatus',
          name: 'Status',
          options: [
            { id: 'opt-todo', name: 'Todo' },
            { id: 'opt-backlog', name: 'Backlog' },
            { id: 'opt-done', name: 'Done' },
          ],
        },
      },
    },
  },
};

// The graphql answer: a success for each mutation, board 1 for the query.
function graphqlAnswer(query, count) {
  if (query.includes('addProjectV2ItemById')) return { data: { addProjectV2ItemById: { item: { id: `PVTI_fake${count}` } } } };
  if (query.includes('updateProjectV2ItemFieldValue')) return { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: 'PVTI_updated' } } } };
  return BOARD_ANSWER;
}

// The issue search: the configured issues, only the open ones when the query says is:open.
function searchAnswer(issues, url) {
  const open = url.searchParams.get('q').includes('is:open');
  const items = issues.filter((issue) => !open || issue.state === 'open');
  return [200, { total_count: items.length, incomplete_results: false, items }];
}

// A create: an id, a number and a node_id, or the configured createStatus.
function createAnswer(state) {
  if (state.createStatus !== 201) return [state.createStatus, { message: 'Server Error' }];
  state.created += 1;
  return [201, { id: 9000 + state.created, number: 300 + state.created, node_id: `I_fake${state.created}` }];
}

// The fake's answer to one request, by its method and path: [status, value].
function route(state, call, url, body) {
  if (call === 'GET /search/issues') return searchAnswer(state.issues, url);
  if (call === `POST ${ISSUES}`) return createAnswer(state);
  if (call === `POST ${SUB_ISSUES}`) return [201, { id: 27, number: 27 }];
  if (call === 'POST /graphql') return [200, graphqlAnswer(body.query, state.requests.length)];
  return [404, { message: 'Not Found' }];
}

// A fake GitHub: the issue search answers the configured issues (only the open ones when the query
// says is:open), a create answers an id, a number and a node_id (or createStatus), the sub-issue
// link answers 201, and graphql answers board 1 with its Status field for the query and a success
// for each mutation.
async function fakeGitHub({ issues = [], createStatus = 201 } = {}) {
  const requests = [];
  const state = { issues, createStatus, created: 0, requests };
  const server = http.createServer(async (request, response) => {
    const body = await readBody(request);
    const url = new URL(request.url, 'http://127.0.0.1');
    requests.push({ method: request.method, path: request.url, url, body, headers: request.headers });
    const [status, value] = route(state, `${request.method} ${url.pathname}`, url, body);
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(value));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    requests,
    calls: (method, pathname) => requests.filter((each) => each.method === method && each.url.pathname === pathname),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// The command, asynchronously (the fake answers from this same process), with an environment of
// its own that points at the fake; with token false, SOURCE_BUG_TOKEN is left out.
function fileSourceBugs(file, port, { token = true } = {}) {
  const env = {
    PATH: process.env.PATH,
    GITHUB_API_URL: `http://127.0.0.1:${port}`,
    GITHUB_GRAPHQL_URL: `http://127.0.0.1:${port}/graphql`,
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_REPOSITORY: 'priitkustala/ai-news-backend',
    GITHUB_RUN_ID: '1',
    GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
  };
  if (token) env.SOURCE_BUG_TOKEN = TOKEN;
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(root, 'dist', 'cli.js'), 'file-source-bugs', file], {
      cwd: root,
      encoding: 'utf8',
      env,
      timeout: 60_000,
    }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : error.code, output: `${stdout}${stderr}` });
    });
  });
}

const graphql = (fake, word) => fake.calls('POST', '/graphql').filter((each) => each.body.query.includes(word));
const searchQuery = (fake) => {
  const searches = fake.calls('GET', '/search/issues');
  assert.equal(searches.length, 1, 'one search');
  return searches[0].url.searchParams.get('q');
};

test('AC-1 one failed source and no open bug: one bug with its title, labels and fields, under #27, on board 1 in Backlog', async (t) => {
  const file = fixture('one-error.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);

  const creates = fake.calls('POST', ISSUES);
  assert.equal(creates.length, 1, 'exactly one create call');
  const issue = creates[0].body;
  assert.equal(issue.title, 'News source github-blog-ai failed: http-301');
  assert.deepEqual([...issue.labels].sort(), ['agent-discovered', 'area-backend', 'effort-S', 'severity-serious', 'type-bug']);
  for (const field of ['Precondition', 'Steps', 'Actual', 'Expected', 'Evidence']) {
    assert.ok(issue.body.includes(field), `the body holds the field ${field}`);
  }
  assert.ok(issue.body.includes('https://github.com/priitkustala/ai-news-backend/actions/runs/1'), 'the body links the run');
  assert.ok(issue.body.includes('priitkustala/ai-news#222'), 'the body names priitkustala/ai-news#222');
  assert.equal(issue.body.includes('the feed answered'), false, 'the error text beyond its kind goes nowhere');

  const links = fake.calls('POST', SUB_ISSUES);
  assert.equal(links.length, 1, 'one sub-issue call on #27');
  assert.equal(links[0].body.sub_issue_id, 9001, 'the id the create returned');

  const queries = fake.calls('POST', '/graphql').filter((each) => !each.body.query.trimStart().startsWith('mutation'));
  assert.equal(queries.length, 1, 'one board query');
  const adds = graphql(fake, 'addProjectV2ItemById');
  assert.equal(adds.length, 1, 'one addProjectV2ItemById');
  assert.ok(JSON.stringify(adds[0].body).includes('I_fake1'), 'the node_id the create returned');
  const updates = graphql(fake, 'updateProjectV2ItemFieldValue');
  assert.equal(updates.length, 1, 'one updateProjectV2ItemFieldValue');
  assert.ok(JSON.stringify(updates[0].body).includes('opt-backlog'), 'the Backlog option');

  assert.ok(fake.requests.length > 0, 'the fake was called');
  for (const request of fake.requests) {
    assert.equal(request.headers.authorization, `Bearer ${TOKEN}`, `${request.method} ${request.path}`);
    assert.equal(request.headers.accept, 'application/vnd.github+json', `${request.method} ${request.path}`);
    assert.equal(request.headers['x-github-api-version'], '2022-11-28', `${request.method} ${request.path}`);
  }
  assert.equal(result.output.includes(TOKEN), false, 'the token is never printed');
});

test('AC-2a an open bug of the same source: no create call, and the output names it', async (t) => {
  const file = fixture('one-error.json');
  const fake = await fakeGitHub({ issues: [{ number: 250, title: 'News source github-blog-ai failed: http-301', state: 'open' }] });
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  const q = searchQuery(fake);
  assert.ok(q.includes('is:open'), q);
  assert.ok(q.includes('repo:priitkustala/ai-news'), q);
  assert.equal(fake.calls('POST', ISSUES).length, 0, 'no create call');
  assert.ok(result.output.includes('priitkustala/ai-news#250'), result.output);
});

test('AC-2b the earlier bug of the source was closed: one create call', async (t) => {
  const file = fixture('one-error.json');
  const fake = await fakeGitHub({ issues: [{ number: 250, title: 'News source github-blog-ai failed: http-301', state: 'closed' }] });
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  const q = searchQuery(fake);
  assert.ok(q.includes('is:open'), q);
  assert.ok(q.includes('repo:priitkustala/ai-news'), q);
  assert.equal(fake.calls('POST', ISSUES).length, 1, 'one create call');
});

test('AC-3a two failed sources: two create calls, one per source', async (t) => {
  const file = fixture('two-errors.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(fake.calls('POST', ISSUES).map((each) => each.body.title), [
    'News source lab-papers failed: http-404',
    'News source model-weekly failed: timeout',
  ]);
  assert.equal(fake.calls('POST', SUB_ISSUES).length, 2, 'two sub-issue calls');
});

test('AC-3b a run with no source error: exit 0 and no request', async (t) => {
  const file = fixture('no-errors.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(fake.requests, []);
});

test('AC-3c a run that failed as a whole: exit 0 and no request', async (t) => {
  const file = fixture('failed-run.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(fake.requests, []);
});

test('AC-4a a report without source_errors is refused by name: exit 1 and no request', async (t) => {
  const file = fixture('missing-field.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 1, result.output);
  assert.ok(result.output.includes('source_errors'), result.output);
  assert.deepEqual(fake.requests, []);
});

test('AC-4b a report whose source_errors is not a list is refused by name: exit 1 and no request', async (t) => {
  const file = fixture('bad-field.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 1, result.output);
  assert.ok(result.output.includes('source_errors'), result.output);
  assert.deepEqual(fake.requests, []);
});

test('AC-4c a create call answering 500: exit 1 and the output names the create call and 500', async (t) => {
  const file = fixture('one-error.json');
  const fake = await fakeGitHub({ createStatus: 500 });
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 1, result.output);
  assert.equal(fake.calls('POST', ISSUES).length, 1, 'the create was called once, no retry');
  assert.match(result.output, /create/);
  assert.ok(result.output.includes('500'), result.output);
  assert.equal(result.output.includes(TOKEN), false, 'the token is never printed');
});

test('AC-4d without SOURCE_BUG_TOKEN: exit 0, one skip line and no request', async (t) => {
  const file = fixture('one-error.json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port, { token: false });
  assert.equal(result.code, 0, result.output);
  assert.ok(result.output.split('\n').includes(SKIPPED), result.output);
  assert.deepEqual(fake.requests, []);
});

// ING-2 (priitkustala/ai-news#240, the approved settlement 200 of 2026-12-10): a run that produced no
// report ends file-source-bugs with one line and exit 0; any other bad report stays loud.
const NO_REPORT = 'file-source-bugs: the job produced no report; nothing to file';

test('ING-2 AC-1 an empty report file: exit 0, the no-report line and no request', async (t) => {
  const file = path.join(fixtures, 'empty-report.txt');
  assert.equal(fs.statSync(file).size, 0);
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  assert.ok(result.output.split('\n').includes(NO_REPORT), result.output);
  assert.deepEqual(fake.requests, []);
});

test('ING-2 AC-2a a white-space-only report file: exit 0, the no-report line and no request', async (t) => {
  const file = path.join(fixtures, 'blank-report.txt');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.length > 0);
  assert.equal(text.trim(), '');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  assert.ok(result.output.split('\n').includes(NO_REPORT), result.output);
  assert.deepEqual(fake.requests, []);
});

test('ING-2 AC-2b a report path that does not exist: exit 0, the no-report line and no request', async (t) => {
  const file = path.join(fixtures, 'absent-report.json');
  assert.equal(fs.existsSync(file), false);
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 0, result.output);
  assert.ok(result.output.split('\n').includes(NO_REPORT), result.output);
  assert.deepEqual(fake.requests, []);
});

test('ING-2 AC-3a a report holding a left curly brace is refused: exit 1, the JSON error and no request', async (t) => {
  const file = path.join(fixtures, 'brace-report.txt');
  assert.equal(fs.readFileSync(file, 'utf8').trim(), '{');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 1, result.output);
  assert.ok(result.output.includes('the report is not JSON'), result.output);
  assert.deepEqual(fake.requests, []);
});

test('ING-2 AC-3b a report holding not json is refused: exit 1, the JSON error and no request', async (t) => {
  const file = path.join(fixtures, 'not-json-report.txt');
  assert.equal(fs.readFileSync(file, 'utf8').trim(), 'not json');
  const fake = await fakeGitHub();
  t.after(fake.close);
  const result = await fileSourceBugs(file, fake.port);
  assert.equal(result.code, 1, result.output);
  assert.ok(result.output.includes('the report is not JSON'), result.output);
  assert.deepEqual(fake.requests, []);
});
