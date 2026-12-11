// `file-source-bugs <report-file>`: a failing news source files its own bug (priitkustala/ai-news#222;
// the approved settlement 165 of 2026-12-04). The last step of the ingest workflow runs it on the run
// report the step ingest keeps. Without the secret SOURCE_BUG_TOKEN it logs one skip line and does
// nothing else. Otherwise it reads the report once through one schema; a run that failed as a whole
// (an outage, not a source's bug) or has no source error files nothing. For each failed source with no
// open bug whose title starts `News source <source id> failed`, it files one bug in
// priitkustala/ai-news, links it under #27 and puts it on board 1 in Backlog. Only the kind of the
// error (the text before its first colon) leaves the run; the token is never logged. Any answer that
// is not 2xx, or a graphql answer with errors, stops the command with exit 1, no retry.
import fs from 'node:fs';

// Where the bugs go (priitkustala/ai-news#222): the repository, its owner's board 1 and the parent epic #27.
const BUG_REPOSITORY = 'priitkustala/ai-news';
const BOARD_OWNER = 'priitkustala';
const BOARD_NUMBER = 1;
const PARENT_ISSUE = 27;
const BACKLOG = 'Backlog';
const LABELS = ['type-bug', 'severity-serious', 'effort-S', 'area-backend', 'agent-discovered'];
const NO_REPORT = 'file-source-bugs: the job produced no report; nothing to file';

// The variables GitHub Actions sets in every step; none has a default here.
const ACTIONS_VARIABLES = ['GITHUB_API_URL', 'GITHUB_GRAPHQL_URL', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY', 'GITHUB_RUN_ID', 'GITHUB_SHA'] as const;
type Actions = Record<(typeof ACTIONS_VARIABLES)[number], string>;

type Log = (line: string) => void;
type SourceError = { source_id: string; error: string };
export type BugReport = { run_id: string | null; run_date: string; status: string; source_errors: SourceError[] };
type Call = (name: string, method: 'GET' | 'POST', url: string, body?: unknown) => Promise<unknown>;
type Board = { projectId: string; fieldId: string; backlogId: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function refuse(what: string, field: string, expected: string): never {
  throw new Error(`file-source-bugs: ${what} field ${field} is missing or not ${expected}`);
}

// The one reader of the report: the four fields the filing needs, each refused by name.
export function parseBugReport(text: string): BugReport {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`file-source-bugs: the report is not JSON: ${messageOf(error)}`, { cause: error });
  }
  if (!isRecord(value)) throw new Error('file-source-bugs: the report is not a JSON object');
  const { run_id, run_date, status, source_errors } = value;
  if (run_id !== null && typeof run_id !== 'string') refuse('the report', 'run_id', 'a string or null');
  if (typeof run_date !== 'string') refuse('the report', 'run_date', 'a string');
  if (typeof status !== 'string') refuse('the report', 'status', 'a string');
  if (!Array.isArray(source_errors)) refuse('the report', 'source_errors', 'a list');
  const errors = source_errors.map((entry: unknown, at) => {
    if (!isRecord(entry) || typeof entry.source_id !== 'string' || typeof entry.error !== 'string') {
      refuse('the report', `source_errors[${at}]`, 'an object with a string source_id and a string error');
    }
    return { source_id: entry.source_id, error: entry.error };
  });
  return { run_id, run_date, status, source_errors: errors };
}

function readActions(env: NodeJS.ProcessEnv): Actions {
  const actions = {} as Actions;
  for (const name of ACTIONS_VARIABLES) {
    const value = env[name];
    if (!value) throw new Error(`file-source-bugs: the variable ${name} is not set`);
    actions[name] = value;
  }
  return actions;
}

// The error's kind: the text before its first colon when it is a plain kind, otherwise other.
export function errorKind(error: string): string {
  const kind = error.split(':', 1)[0];
  return /^[a-z0-9-]+$/.test(kind) ? kind : 'other';
}

// One call of the GitHub interface: its answer's JSON, or an error naming the call and the HTTP status.
function gitHub(token: string, fetchFn: typeof fetch): Call {
  return async (name, method, url, body) => {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`file-source-bugs: the ${name} call got no answer: ${messageOf(error)}`, { cause: error });
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`file-source-bugs: the ${name} call answered HTTP ${response.status}: ${text.slice(0, 300)}`);
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`file-source-bugs: the ${name} call answered HTTP ${response.status} with no JSON: ${messageOf(error)}`, { cause: error });
    }
  };
}

async function graphql(call: Call, actions: Actions, name: string, query: string, variables: Record<string, unknown> = {}) {
  const answer = await call(name, 'POST', actions.GITHUB_GRAPHQL_URL, { query, variables });
  if (!isRecord(answer) || answer.errors !== undefined || !isRecord(answer.data)) {
    throw new Error(`file-source-bugs: the ${name} call answered HTTP 200 with errors: ${JSON.stringify(isRecord(answer) ? answer.errors : answer).slice(0, 300)}`);
  }
  return answer.data;
}

// The open bugs of failing sources, by title.
async function openBugs(call: Call, actions: Actions): Promise<{ number: number; title: string }[]> {
  const q = `repo:${BUG_REPOSITORY} is:issue is:open in:title "News source"`;
  const answer = await call('search', 'GET', `${actions.GITHUB_API_URL}/search/issues?${new URLSearchParams({ q, per_page: '100' })}`);
  if (!isRecord(answer) || !Array.isArray(answer.items)) refuse('the search answer', 'items', 'a list');
  return answer.items.map((item: unknown, at) => {
    if (!isRecord(item) || typeof item.number !== 'number' || typeof item.title !== 'string') {
      refuse('the search answer', `items[${at}]`, 'an issue with a number and a title');
    }
    return { number: item.number, title: item.title };
  });
}

function bugBody(actions: Actions, report: BugReport, kind: string): string {
  return [
    `**Precondition:** production at the commit ${actions.GITHUB_SHA} of ai-news-backend.`,
    '**Steps:** the scheduled ingest run and the feed request of the source.',
    `**Actual:** the error kind ${kind}, run date ${report.run_date}, run id ${report.run_id ?? 'none'}.`,
    '**Expected:** the source answers and the run ends completed.',
    `**Evidence:** ${actions.GITHUB_SERVER_URL}/${actions.GITHUB_REPOSITORY}/actions/runs/${actions.GITHUB_RUN_ID}`,
    '',
    'Filed by the ingest workflow of ai-news-backend (priitkustala/ai-news#222).',
  ].join('\n');
}

async function createBug(call: Call, actions: Actions, report: BugReport, sourceId: string, kind: string) {
  const answer = await call(`create (POST /repos/${BUG_REPOSITORY}/issues for ${sourceId})`, 'POST', `${actions.GITHUB_API_URL}/repos/${BUG_REPOSITORY}/issues`, {
    title: `News source ${sourceId} failed: ${kind}`,
    labels: LABELS,
    body: bugBody(actions, report, kind),
  });
  if (!isRecord(answer) || typeof answer.id !== 'number' || typeof answer.number !== 'number' || typeof answer.node_id !== 'string') {
    refuse('the create answer', 'id, number or node_id', 'present');
  }
  return { id: answer.id, number: answer.number, nodeId: answer.node_id };
}

async function readBoard(call: Call, actions: Actions): Promise<Board> {
  const data = await graphql(call, actions, 'board query', `query {
  user(login: "${BOARD_OWNER}") {
    projectV2(number: ${BOARD_NUMBER}) {
      id
      field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
    }
  }
}`);
  const project = boardProject(data);
  const field = statusField(project.field);
  return { projectId: project.id, fieldId: field.id, backlogId: backlogOption(field.options) };
}

const BOARD_PROJECT = `user.projectV2 of board ${BOARD_NUMBER} with its Status field`;

// The board answer's project with its id, refused by name when absent.
function boardProject(data: Record<string, unknown>): { id: string; field: unknown } {
  const project = isRecord(data.user) ? data.user.projectV2 : undefined;
  if (!isRecord(project) || typeof project.id !== 'string') refuse('the board answer', BOARD_PROJECT, 'present');
  return { id: project.id, field: project.field };
}

// The project's Status field with its id and options, refused by name when absent.
function statusField(field: unknown): { id: string; options: unknown[] } {
  if (!isRecord(field) || typeof field.id !== 'string' || !Array.isArray(field.options)) refuse('the board answer', BOARD_PROJECT, 'present');
  return { id: field.id, options: field.options };
}

// The id of the Status option Backlog, refused by name when absent.
function backlogOption(options: unknown[]): string {
  const backlog = options.find((option) => isRecord(option) && option.name === BACKLOG);
  if (!isRecord(backlog) || typeof backlog.id !== 'string') refuse('the board answer', `the Status option ${BACKLOG}`, 'present');
  return backlog.id;
}

async function putInBacklog(call: Call, actions: Actions, board: Board, nodeId: string): Promise<void> {
  const added = await graphql(call, actions, 'addProjectV2ItemById',
    'mutation($project: ID!, $content: ID!) { addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }',
    { project: board.projectId, content: nodeId });
  const item = isRecord(added.addProjectV2ItemById) && isRecord(added.addProjectV2ItemById.item) ? added.addProjectV2ItemById.item : undefined;
  if (!item || typeof item.id !== 'string') refuse('the addProjectV2ItemById answer', 'item.id', 'a string');
  await graphql(call, actions, 'updateProjectV2ItemFieldValue',
    'mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) { updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }',
    { project: board.projectId, item: item.id, field: board.fieldId, option: board.backlogId });
}

// The report text, or undefined when the job produced no report (priitkustala/ai-news#240): the file does not
// exist or holds only white space; any other read error is refused with its message and cause.
function readReport(file: string): string | undefined {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    // A missing file is no report by design; every other error is rethrown with its cause.
    if (isRecord(error) && error.code === 'ENOENT') return undefined;
    throw new Error(`file-source-bugs: the report ${file} cannot be read: ${messageOf(error)}`, { cause: error });
  }
  return text.trim() === '' ? undefined : text;
}

export async function fileSourceBugs(file: string, env: NodeJS.ProcessEnv, fetchFn: typeof fetch, log: Log): Promise<void> {
  const token = env.SOURCE_BUG_TOKEN;
  if (!token) {
    log('file-source-bugs: skipped: the secret SOURCE_BUG_TOKEN is not set');
    return;
  }
  const text = readReport(file);
  if (text === undefined) {
    log(NO_REPORT);
    return;
  }
  const report = parseBugReport(text);
  const actions = readActions(env);
  if (report.status === 'failed' || report.source_errors.length === 0) {
    log(`file-source-bugs: no bug to file (status ${report.status}, ${report.source_errors.length} source errors)`);
    return;
  }
  const call = gitHub(token, fetchFn);
  const open = await openBugs(call, actions);
  const seen = new Set<string>();
  let board: Board | undefined;
  for (const { source_id: sourceId, error } of report.source_errors) {
    if (seen.has(sourceId)) continue;
    seen.add(sourceId);
    const existing = open.find((issue) => issue.title.startsWith(`News source ${sourceId} failed`));
    if (existing) {
      log(`file-source-bugs: ${sourceId} already open as ${BUG_REPOSITORY}#${existing.number}`);
      continue;
    }
    const kind = errorKind(error);
    const bug = await createBug(call, actions, report, sourceId, kind);
    await call(`sub-issue link (POST /repos/${BUG_REPOSITORY}/issues/${PARENT_ISSUE}/sub_issues)`, 'POST',
      `${actions.GITHUB_API_URL}/repos/${BUG_REPOSITORY}/issues/${PARENT_ISSUE}/sub_issues`, { sub_issue_id: bug.id });
    board ??= await readBoard(call, actions);
    await putInBacklog(call, actions, board, bug.nodeId);
    log(`file-source-bugs: filed ${BUG_REPOSITORY}#${bug.number} for ${sourceId} (${kind}), on board ${BOARD_NUMBER} in Backlog under #${PARENT_ISSUE}`);
  }
}
