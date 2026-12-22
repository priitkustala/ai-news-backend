// Fixture feed server of the local test environment (priitkustala/ai-news#40; Locked, Local
// test environment, row Fixture feed server, port 8081): canned RSS and Atom files under
// feeds/, failing and malformed feeds, a feed shaped like the Anthropic mirror and a fixture
// Reddit Data API listing. No internet egress: every address it serves is local. A feed
// address may carry `run` (the scenario's run marker) and `at` (an ISO 8601 instant); the
// templates use them as {{run}}, {{at_iso}} and {{at_rfc822}}, so a seeded source's feed
// carries the marker of the scenario that seeded it; {{origin}} is this server's own address
// as the request reached it. /stall/body and /disconnect/body send their headers and then
// stall or drop the connection (bounded retry of a body read, S-02 round 2). With
// FIXTURE_LOG_REQUESTS=1 every request path is logged to standard output; a request for
// /entities/never-request.dtd is always logged, because no job may ever make it. The Reddit
// routes stand in for Reddit's OAuth and Data API (S-07, priitkustala/ai-news#44): POST
// /reddit/api/v1/access_token answers an application-only token to an HTTP Basic request with
// grant_type client_credentials (401 otherwise); the listing and /reddit/api/info.json need a
// bearer authorization (401 without one); info.json answers every t3_ id of its id parameter
// as a post marked removed (the fixture's "removed on Reddit"). GET /requests answers the
// in-memory log of the last 2000 request paths with their queries (/requests and /health left
// out), and GET /redirect/STATUS/N/ID answers STATUS with a Location to the same route with N-1
// or, at N 1, to ok.xml with run set to the run marker and ID and target=ID, at this origin or,
// with to=other, at this server's own IPv4 address (redirects within a site,
// priitkustala/ai-news#108). /pages/NAME.html and /pages/blocked/NAME.html serve the synthetic
// news pages under pages/, filled like the feeds and with {{page_date_0}}, {{page_date_6}} and
// {{page_date_13}} as the "Mon D, YYYY" text (UTC) of at minus 0, 6 and 13 days, and /robots.txt
// disallows /pages/blocked/ to every agent (the page reader, priitkustala/ai-news-backend#41).
// The article digest (priitkustala/ai-news-backend#55) gets a stand-in for the model vendor's chat
// completions at POST /model/MODE/KEY/chat/completions (its calls recorded per KEY and read back at
// GET /model-calls/KEY, each call with the time it arrived as at) and synthetic article pages at
// /digest-pages/KIND/NAME.html, of which /robots.txt disallows /digest-pages/blocked/. Three modes
// for every story of the day (priitkustala/ai-news#191): slow answers the valid reply after 1000
// milliseconds, nocontent answers 200 in the vendor's form with content null, and http429 answers
// 429 with the stub error body. The mode len599thenvalid (priitkustala/ai-news#218) answers the reply
// of len599 to the first call under a key and the valid reply to every later call under it.
// The Hacker News API stand-in (priitkustala/ai-news-backend#70) answers
// /hackernews/SET/RUN/v0/topstories.json with the 35 ids 1001 to 1035 and
// /hackernews/SET/RUN/v0/item/ID.json with an item generated from the path (the run marker is in
// the path, because an item address beside the list carries no query): among the first 30, four
// stories with a link and an AI word, stories with a link and no AI word, an Ask HN without a link,
// a job, a deleted and a dead item; 1031 to 1035 stories with a link and an AI word. Each title
// starts with RUN-hn-ID, each link is the synthetic article page /digest-pages/long/RUN-hn-ID.html,
// and time is the request time minus ID - 1000 minutes. SET top is that layout, item500 answers 500
// for the item 1001, and shared gives the item 1001 the external address of the fixture Reddit post,
// three hours earlier. GET /requests also answers details: per logged request its path, user-agent
// and whether a cookie header came.
// The page kind slowonce (priitkustala/ai-news#266) answers a NAME's first request as slow and every later one as long.
// The modes draftfit and draftover (priitkustala/ai-news#302) answer a Daily debrief draft as a JSON text of 3 stories
// numbered 1 to 3 and 2 ticker lines: draftfit within 400 words a reader sees, draftover with exactly 452.
// Node 22's built-in modules only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.FIXTURE_PORT ?? 8081);
const OVERSIZED_BYTES = 3 * 1024 * 1024;
const REQUEST_LOG_LIMIT = 2000;
const requestLog = [];
const requestDetails = [];
// A 1x1 PNG, for the image addresses of the seeded items.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// The stand-in model's replies (priitkustala/ai-news-backend#55), every text invented. Counted with
// the digest's own rule (a sentence ends at . ! or ? before white space or the end): STUB_DIGEST
// 820 characters and 5 sentences; STUB_LEN_599 599 and 5; STUB_LEN_1201 1201 and 5;
// STUB_THREE_SENTENCES 704 and 3; STUB_NINE_SENTENCES 711 and 9; STUB_LINK 623 and 5, with a link.
const STUB_DIGEST = [
  'An invented research lab released a small, open model that condenses long technical reports into short briefings for busy engineering teams in energy, water and transport.',
  'The lab said the model was trained on synthetic documents only, and that it runs on a single laptop graphics card without any cloud service at all.',
  'Early testers at three fictional companies reported that the briefings kept the key figures of each report while dropping repeated passages and lengthy footnotes.',
  'The release also includes an evaluation kit with two hundred made-up reports, so that other teams can compare their own tools against the same set of documents.',
  'The lab plans a larger version next spring and asked readers to send feedback on accuracy, speed and the clarity of the generated briefings before the end of the calendar year.',
].join(' ');
const STUB_LEN_599 = [
  'An invented city council tested a small AI assistant that answers questions about bus timetables in four fictional districts.',
  'The council said the assistant reads only the published timetables and never stores the questions that residents type into it.',
  'During the trial the assistant answered most questions correctly, but it struggled with late night routes and holiday changes.',
  'The council will publish a short report on the trial next month, and plans to ask residents for their views on the service.',
  'A second trial with ferry timetables is planned for the summer if the first report is positive.',
].join(' ');
const STUB_LEN_1201 = [
  'An invented robotics company introduced a warehouse robot that uses a compact vision model to recognise boxes and bags of many shapes, colours and sizes on crowded shelves in large regional warehouses.',
  'The company said the robot learned from a large set of synthetic warehouse scenes, which it generated with a simulator instead of collecting photographs from real customer sites, and it tested the robot on more than one thousand simulated layouts before any real pilot began.',
  'In a fictional pilot at two distribution centres, the robot picked items with far fewer errors than the previous system and needed much less help from the staff who supervise the night shifts and the busy weekend shifts.',
  'The company also published a safety note that explains how the robot slows down near people, how it reports a blocked aisle, and how an operator can stop it from a handheld panel at any time during a shift.',
  'Pricing was not announced, but the company expects to offer the robot to small warehouses early next year through a monthly rental plan that includes maintenance, software updates and a training course for the local warehouse team, and it will report on the first installations in a public note.',
].join(' ');
const STUB_THREE_SENTENCES = [
  'An invented university group described a new method for training a small language model on spreadsheets, so that the model can explain the trends in a table in plain words for readers who do not work with numbers every day.',
  'The group said the method needs far less computing power than earlier approaches because it reuses a compact encoder for the table cells and only trains a thin layer on top of it, which keeps the cost of an experiment low.',
  'The authors released their synthetic training tables and a small benchmark of made-up business reports, and they invited other groups to test the method on new kinds of tables, including weather records, school timetables and invented sports league results.',
].join(' ');
const STUB_NINE_SENTENCES = [
  'An invented startup launched a note taking app with a built-in AI helper for students.',
  'The helper sorts notes into topics and suggests short titles for each one.',
  'The startup said all processing happens on the device of the user.',
  'No note is sent to a server unless the user turns on the sync feature.',
  'Early reviewers in a fictional magazine praised the clean design of the app.',
  'They also noted that the helper sometimes mixes up notes with similar words.',
  'The startup promised a fix for that problem in the next monthly update.',
  'A paid plan with shared notebooks for small teams will follow later this year.',
  'The free version stays available and keeps every feature of the first release, including the offline mode.',
].join(' ');
const STUB_LINK = [
  'An invented weather service released an open AI model that predicts rain over small regions a few hours ahead with fine detail.',
  'The service said the model was trained on synthetic radar maps, and that it runs in minutes on an ordinary office computer.',
  'In a fictional test season the model warned of short heavy showers earlier than the older system that forecasters used before.',
  'The service published the model and its documentation at https://example.com/x for other forecasters who want to try it.',
  'It also plans a version for snow and hail next winter and will ask local farmers for their feedback on the early forecasts.',
].join(' ');
// The Daily debrief drafts (priitkustala/ai-news#302), every text invented. A word is a run of characters
// between white space; a reader sees the ticker lines and each title and what_happened. The stories come
// in the order 2, 1, 3, so that the stored position follows the feed order and not the reply order.
const DRAFT_FIT = {
  ticker_lines: [
    'An invented lab ships a briefing model that runs on one laptop.',
    'A fictional council tries an AI helper for bus timetables.',
  ],
  stories: [
    {
      n: 2, title: 'Fictional council tests a timetable assistant', category: 'policy',
      what_happened: 'An invented city council tried an AI assistant that answers questions about bus timetables in four fictional districts.',
      why_it_matters: 'Public services may use small assistants that read only published data.',
      your_move: 'Check which published data your own team could expose to such a helper.',
    },
    {
      n: 1, title: 'Invented lab releases a laptop briefing model', category: 'releases',
      what_happened: 'An invented research lab released a small open model that condenses long technical reports into short briefings.',
      why_it_matters: 'Teams without cloud budgets can try report summaries on their own hardware.',
      your_move: 'Run the evaluation kit on three of your own made-up reports.',
    },
    {
      n: 3, title: 'Made-up study trains a model on spreadsheets', category: 'research',
      what_happened: 'An invented university group trained a small language model to explain the trends in a table in plain words.',
      why_it_matters: 'Cheaper training methods widen who can build such tools.',
      your_move: 'Note the benchmark and compare it with your own table tools.',
    },
  ],
};
const DRAFT_FILLER = 'The invented trial ran for six made-up weeks in a fictional town and used no real data at all.'.split(' ');
const visibleWords = (draft) => [...draft.ticker_lines, ...draft.stories.flatMap((s) => [s.title, s.what_happened])]
  .join(' ').split(/\s+/).filter(Boolean).length;
// DRAFT_FIT with filler words added to the last story's what_happened until a reader sees exactly 452 words.
const DRAFT_OVER = structuredClone(DRAFT_FIT);
DRAFT_OVER.stories[2].what_happened += ' ' + Array.from({ length: 452 - visibleWords(DRAFT_FIT) },
  (_, i) => DRAFT_FILLER[i % DRAFT_FILLER.length]).join(' ');
const MODEL_REPLIES = {
  valid: STUB_DIGEST,
  len599: STUB_LEN_599,
  len599thenvalid: STUB_LEN_599,
  len1201: STUB_LEN_1201,
  three: STUB_THREE_SENTENCES,
  nine: STUB_NINE_SENTENCES,
  link: STUB_LINK,
  none: 'NONE',
  fail401second: STUB_DIGEST,
  slow: STUB_DIGEST,
  nocontent: null,
  http429: null,
  draftfit: JSON.stringify(DRAFT_FIT),
  draftover: JSON.stringify(DRAFT_OVER),
};
const MODEL_CALL_KEYS_LIMIT = 200;
const modelCalls = new Map();
// The names a slowonce page was asked for (priitkustala/ai-news#266), bounded like modelCalls.
const slowOnceNames = new Set();

// The kind a slowonce page of NAME answers as: slow at its first request, long at every later one.
function slowOnceKind(name) {
  if (slowOnceNames.has(name)) return 'long';
  slowOnceNames.add(name);
  if (slowOnceNames.size > MODEL_CALL_KEYS_LIMIT) slowOnceNames.delete(slowOnceNames.values().next().value);
  return 'slow';
}

// The paragraphs of the synthetic article pages (priitkustala/ai-news-backend#55), every text invented.
const DIGEST_PARAGRAPHS = [
  'An invented laboratory described a compact AI model that turns long maintenance logs into short daily notes for the crews of a fictional tram network.',
  'The team said the model reads only the logs that the crews already write by hand, and that no passenger data of any kind is used in the work.',
  'In a trial of six made-up weeks the notes pointed to worn brake parts earlier than the older checklist, according to the laboratory &amp; its partners.',
  'Engineers at the fictional depot said the notes saved them time, although they still check every warning before a tram leaves the yard in the morning.',
  'The laboratory plans to publish the trial data as a synthetic set, so that other groups can repeat the &quot;log to note&quot; experiment on their own.',
  'A spokesperson added that the model is small enough to run on the depot&#39;s own computer &lt;without&gt; any connection to an outside service.',
];

function digestText(paragraphs) {
  return Array.from({ length: paragraphs }, (_, n) => `<p>Section ${n + 1}.&nbsp;${DIGEST_PARAGRAPHS[n % DIGEST_PARAGRAPHS.length]}</p>`).join('\n');
}

// A synthetic article page of KIND for NAME: long about 4500 characters of text, big about 15000,
// short 300, marker the long text with the string NAME-marker once in a paragraph; blocked is the
// long page (its path is disallowed by /robots.txt).
function digestPage(kind, name) {
  let body;
  if (kind === 'short') {
    body = `<p>${'A short invented notice about an AI tool for a fictional library. '.repeat(5).slice(0, 300)}</p>`;
  } else {
    body = digestText(kind === 'big' ? 95 : 29);
    if (kind === 'marker') body += `\n<p>The invented trial closes with the reference ${name}-marker for the fixture.</p>`;
  }
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>Fixture page</title>\n` +
    `<style>body { font-family: sans-serif; } .hidden { display: none; }</style>\n` +
    `<script>window.fixtureScriptText = 'script text that is never part of the article';</script></head>\n` +
    `<body><!-- a fixture comment that is never part of the article -->\n<article>\n${body}\n</article>\n` +
    `<noscript>noscript text that is never part of the article</noscript></body></html>\n`;
}

// The stand-in for the vendor's chat completions (priitkustala/ai-news-backend#55): the call is recorded
// under KEY and answered in the vendor's form with the reply of MODE.
async function modelCompletion(request, response, mode, key) {
  if (!hasBearer(request)) {
    return send(response, 401, 'application/json', JSON.stringify({ error: { message: 'stub', type: 'invalid_request_error' } }));
  }
  let body;
  try {
    body = JSON.parse(await readBody(request, 65536));
  } catch {
    return send(response, 400, 'application/json', JSON.stringify({ error: { message: 'stub', type: 'invalid_request_error' } }));
  }
  if (!modelCalls.has(key)) {
    modelCalls.set(key, []);
    if (modelCalls.size > MODEL_CALL_KEYS_LIMIT) modelCalls.delete(modelCalls.keys().next().value);
  }
  const calls = modelCalls.get(key);
  const n = calls.length + 1;
  calls.push({ n, body, at: Date.now() });
  if (mode === 'fail401second' && n === 2) {
    return send(response, 401, 'application/json', JSON.stringify({ error: { message: 'stub', type: 'invalid_request_error' } }));
  }
  if (mode === 'http429') {
    return send(response, 429, 'application/json', JSON.stringify({ error: { message: 'stub', type: 'invalid_request_error' } }));
  }
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 1000));
  const content = mode === 'len599thenvalid' && n > 1 ? MODEL_REPLIES.valid : MODEL_REPLIES[mode];
  return send(response, 200, 'application/json', JSON.stringify({
    id: `stub-${key}-${n}`,
    object: 'chat.completion',
    model: 'gpt-6-luna',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1200, completion_tokens: 210, total_tokens: 1410 },
  }));
}

function params(url) {
  const run = url.searchParams.get('run') ?? '';
  const at = new Date(url.searchParams.get('at') ?? Date.now());
  return {
    run: /^[A-Za-z0-9-]{1,64}$/.test(run) ? run : 'fixture',
    at: Number.isNaN(at.getTime()) ? new Date() : at,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pageDate(at, days) {
  const day = new Date(at.getTime() - days * 24 * 3600 * 1000);
  return `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}, ${day.getUTCFullYear()}`;
}

function fill(template, { run, at, origin }) {
  return template
    .replaceAll('{{page_date_0}}', pageDate(at, 0))
    .replaceAll('{{page_date_6}}', pageDate(at, 6))
    .replaceAll('{{page_date_13}}', pageDate(at, 13))
    .replaceAll('{{origin}}', origin)
    .replaceAll('{{run}}', run)
    .replaceAll('{{at_iso}}', at.toISOString())
    .replaceAll('{{at_rfc822}}', at.toUTCString())
    .replace('{{oversized}}', () => 'x'.repeat(OVERSIZED_BYTES));
}

function arxiv({ run, at }, count) {
  const items = Array.from({ length: count }, (_, n) =>
    `    <item><title>${run}-arxiv-${n + 1} A synthetic paper on agents</title>` +
    `<link>https://arxiv.org/abs/ai-news-fixture-${run}-${n + 1}</link>` +
    `<description>Synthetic abstract ${n + 1}.</description><pubDate>${at.toUTCString()}</pubDate></item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>arXiv cs.AI (fixture)</title>` +
    `<link>https://arxiv.org/list/cs.AI/recent</link><description>Fixture</description>\n${items}\n</channel></rss>\n`;
}

function redditListing({ run, at }, community, omit) {
  const created = Math.floor(at.getTime() / 1000);
  const admitted = {
    kind: 't3',
    data: {
      id: `${run}-admitted`, subreddit: community, title: `${run}-reddit-admitted synthetic post`,
      author: `fixture-author-${run}`, permalink: `/r/${community}/comments/${run}/admitted/`,
      url: `https://external.example.com/ai-news-fixture/${run}-reddit-admitted`, is_self: false,
      post_hint: 'link', created_utc: created, removed_by_category: null,
    },
  };
  const image = {
    kind: 't3',
    data: {
      id: `${run}-image`, subreddit: community, title: `${run}-reddit-image synthetic image post`,
      author: `fixture-author-${run}`, permalink: `/r/${community}/comments/${run}/image/`,
      url: `https://i.redd.it/ai-news-fixture-${run}.png`, is_self: false, post_hint: 'image', created_utc: created,
      removed_by_category: null,
    },
  };
  const children = omit === 'admitted' ? [image] : [admitted, image];
  return JSON.stringify({ kind: 'Listing', data: { after: null, before: null, children } });
}

// The Hacker News API stand-in (priitkustala/ai-news-backend#70): the list and one item of SET for RUN.
const HN_IDS = Array.from({ length: 35 }, (_, n) => 1001 + n);
const HN_AI_WORDS = {
  1001: 'synthetic AI model for tide charts',
  1002: 'synthetic LLM notes from a tram depot',
  1003: 'synthetic machine learning study of bird songs',
  1004: 'synthetic neural network for library shelves',
};

function hackerNewsWords(id) {
  if (HN_AI_WORDS[id]) return HN_AI_WORDS[id];
  if (id > 1030) return 'synthetic AI story beyond the top thirty';
  return 'synthetic note about a quiet harbour';
}

function hackerNewsItem(set, run, id, origin) {
  if (!HN_IDS.includes(id)) return null;
  const shared = set === 'shared' && id === 1001;
  const time = Math.floor(Date.now() / 1000) - (id - 1000) * 60 - (shared ? 3 * 3600 : 0);
  const prefix = `${run}-hn-${id}`;
  const url = shared ? `https://external.example.com/ai-news-fixture/${run}-reddit-admitted` : `${origin}/digest-pages/long/${prefix}.html`;
  if (id === 1007) return { id, type: 'story', time, title: `${prefix} Ask HN: which AI tools does a fictional team use`, text: 'A synthetic question.' };
  if (id === 1008) return { id, type: 'job', time, title: `${prefix} a fictional lab hires AI engineers`, url };
  if (id === 1009) return { id, type: 'story', time, deleted: true };
  if (id === 1010) return { id, type: 'story', time, title: `${prefix} synthetic AI story that is dead`, url, dead: true };
  return { id, type: 'story', time, title: `${prefix} ${hackerNewsWords(id)}`, url };
}

function redditRemoved(ids) {
  const children = ids.filter((id) => /^t3_[A-Za-z0-9_-]{1,80}$/.test(id)).map((name) => ({
    kind: 't3',
    data: { id: name.slice(3), name, title: '[removed]', author: '[deleted]', removed_by_category: 'deleted' },
  }));
  return JSON.stringify({ kind: 'Listing', data: { after: null, before: null, children } });
}

function readBody(request, limit = 4096) {
  return new Promise((resolve) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { body += chunk; if (body.length > limit) request.destroy(); });
    request.on('end', () => resolve(body));
    request.on('error', () => resolve(''));
  });
}

async function redditToken(request, response) {
  const basic = /^Basic [A-Za-z0-9+/=]+$/.test(request.headers.authorization ?? '');
  const form = new URLSearchParams(await readBody(request));
  if (!basic || form.get('grant_type') !== 'client_credentials') {
    return send(response, 401, 'application/json', JSON.stringify({ error: 'unauthorized' }));
  }
  return send(response, 200, 'application/json',
    JSON.stringify({ access_token: crypto.randomBytes(18).toString('base64url'), token_type: 'bearer', expires_in: 3600, scope: 'read' }));
}

const hasBearer = (request) => /^bearer \S+$/i.test(request.headers.authorization ?? '');

function send(response, status, type, body) {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  response.end(body);
}

function redirect(request, response, url, { run, origin }, status, hops, id) {
  let location;
  if (hops > 1) location = `${origin}/redirect/${status}/${hops - 1}/${id}${url.search}`;
  else {
    const query = new URLSearchParams(url.search);
    query.set('run', `${run}-${id}`);
    query.set('target', id);
    const address = (request.socket.localAddress ?? '127.0.0.1').replace(/^::ffff:/, '');
    const base = query.get('to') === 'other' ? `http://${address}:${PORT}` : origin;
    location = `${base}/feeds/ok.xml?${query}`;
  }
  response.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', Location: location });
  response.end(`fixture redirect ${status}\n`);
}

// The in-memory log of GET /requests (/requests and /health left out), the paths and their details
// (priitkustala/ai-news-backend#70), and, with FIXTURE_LOG_REQUESTS=1, the request line on standard
// output for every request.
function logRequest(request, url) {
  if (url.pathname !== '/requests' && url.pathname !== '/health') {
    requestLog.push(url.pathname + url.search);
    requestDetails.push({ path: url.pathname + url.search, user_agent: request.headers['user-agent'] ?? null, cookie: request.headers.cookie !== undefined });
    if (requestLog.length > REQUEST_LOG_LIMIT) requestLog.splice(0, requestLog.length - REQUEST_LOG_LIMIT);
    if (requestDetails.length > REQUEST_LOG_LIMIT) requestDetails.splice(0, requestDetails.length - REQUEST_LOG_LIMIT);
  }
  if (process.env.FIXTURE_LOG_REQUESTS === '1') process.stdout.write(`request ${new Date().toISOString()} ${request.method} ${url.pathname}\n`);
}

const READ = ['GET', 'HEAD'];

// A route of the server (priitkustala/ai-news-backend#97): its methods (a list of method names, or
// 'ANY'), a regular expression on the path, and the handler (request, response, url, p, match) that
// answers it, where p holds run, at and origin and match is the pattern's match on the path.
function route(methods, pattern, handler) {
  return { methods, pattern, handler };
}

// A story adds one route in its place in this matching order, e.g. route(READ, /^\/feeds\/slow\.xml$/, (request, response, url, p) => send(response, 200, 'application/rss+xml; charset=utf-8', arxiv(p, 1))),
const routes = [
  route('ANY', /^\/entities\/never-request\.dtd$/, (request, response) =>
    send(response, 200, 'application/xml-dtd', '<!ENTITY never "never">\n')),
  route('ANY', /^\/(stall|disconnect)\/body\/[A-Za-z0-9-]+$/, (request, response, url, p, match) => {
    response.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'no-store' });
    response.write('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>');
    if (match[1] === 'disconnect') setTimeout(() => request.socket.destroy(), 100);
    else {
      const stall = setTimeout(() => response.end('</channel></rss>\n'), 120_000);
      response.on('close', () => clearTimeout(stall));
    }
  }),
  route(['POST'], /^\/reddit\/api\/v1\/access_token$/, (request, response) => redditToken(request, response)),
  route(['POST'], /^\/model\/([A-Za-z0-9-]{1,64})\/([A-Za-z0-9-]{1,64})\/chat\/completions$/, (request, response, url, p, match) => {
    if (!Object.hasOwn(MODEL_REPLIES, match[1])) return send(response, 404, 'text/plain', 'no such stand-in mode\n');
    return modelCompletion(request, response, match[1], match[2]);
  }),
  route(['GET'], /^\/model-calls\/([A-Za-z0-9-]{1,64})$/, (request, response, url, p, match) =>
    send(response, 200, 'application/json', JSON.stringify({ calls: modelCalls.get(match[1]) ?? [] }))),
  route(['GET'], /^\/digest-pages\/(long|big|short|marker|missing|slow|slowonce|blocked)\/([A-Za-z0-9-]{1,80})\.html$/, (request, response, url, p, match) => {
    if (match[1] === 'missing') return send(response, 404, 'text/plain', 'no such fixture page\n');
    const kind = match[1] === 'slowonce' ? slowOnceKind(match[2]) : match[1];
    const page = digestPage(kind === 'slow' || kind === 'blocked' ? 'long' : kind, match[2]);
    if (kind !== 'slow') return send(response, 200, 'text/html; charset=utf-8', page);
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.flushHeaders();
    const late = setTimeout(() => response.end(page), 11_000);
    response.on('close', () => clearTimeout(late));
  }),
  route(READ, /^\/health$/, (request, response) => send(response, 200, 'text/plain', 'ok\n')),
  route(READ, /^\/requests$/, (request, response) => send(response, 200, 'application/json', JSON.stringify({ requests: requestLog, details: requestDetails }))),
  route(READ, /^\/redirect\/(\d{3})\/([1-9])\/([A-Za-z0-9-]+)$/, (request, response, url, p, match) =>
    redirect(request, response, url, p, Number(match[1]), Number(match[2]), match[3])),
  route(READ, /^\/status\/(\d{3})\/[A-Za-z0-9-]+$/, (request, response, url, p, match) =>
    send(response, Number(match[1]), 'text/plain', `fixture status ${match[1]}\n`)),
  route(READ, /^\/feeds\/arxiv\.xml$/, (request, response, url, p) => {
    const count = Math.min(Math.max(Number(url.searchParams.get('count') ?? 25) || 25, 1), 200);
    return send(response, 200, 'application/rss+xml; charset=utf-8', arxiv(p, count));
  }),
  route(READ, /^\/feeds\/([a-z0-9-]+\.xml)$/, (request, response, url, p, match) => {
    const file = path.join(ROOT, 'feeds', match[1]);
    if (!fs.existsSync(file)) return send(response, 404, 'text/plain', 'no such fixture feed\n');
    const body = fill(fs.readFileSync(file, 'utf8'), p);
    return send(response, 200, body.includes('<feed') ? 'application/atom+xml; charset=utf-8' : 'application/rss+xml; charset=utf-8', body);
  }),
  route(READ, /^\/robots\.txt$/, (request, response) =>
    send(response, 200, 'text/plain', 'User-agent: *\nDisallow: /pages/blocked/\nDisallow: /digest-pages/blocked/\n')),
  route(READ, /^\/pages\/(?:blocked\/)?([a-z0-9-]+\.html)$/, (request, response, url, p, match) => {
    const file = path.join(ROOT, 'pages', match[1]);
    if (!fs.existsSync(file)) return send(response, 404, 'text/plain', 'no such fixture page\n');
    return send(response, 200, 'text/html; charset=utf-8', fill(fs.readFileSync(file, 'utf8'), p));
  }),
  route(READ, /^\/entities\/xxe\.txt$/, (request, response, url, p) => send(response, 200, 'text/plain', `xxe-${p.run}`)),
  route(READ, /^\/reddit\/api\/info\.json$/, (request, response, url) => {
    if (!hasBearer(request)) return send(response, 401, 'application/json', JSON.stringify({ error: 'unauthorized' }));
    return send(response, 200, 'application/json', redditRemoved((url.searchParams.get('id') ?? '').split(',').slice(0, 100)));
  }),
  route(READ, /^\/reddit\/r\/([A-Za-z0-9_-]+)\/new\.json$/, (request, response, url, p, match) => {
    if (!hasBearer(request)) return send(response, 401, 'application/json', JSON.stringify({ error: 'unauthorized' }));
    return send(response, 200, 'application/json', redditListing(p, match[1], url.searchParams.get('omit')));
  }),
  route(READ, /^\/hackernews\/(top|item500|shared)\/([A-Za-z0-9-]{1,64})\/v0\/topstories\.json$/, (request, response) =>
    send(response, 200, 'application/json', JSON.stringify(HN_IDS))),
  route(READ, /^\/hackernews\/(top|item500|shared)\/([A-Za-z0-9-]{1,64})\/v0\/item\/(\d{1,9})\.json$/, (request, response, url, p, match) => {
    const id = Number(match[3]);
    if (match[1] === 'item500' && id === 1001) return send(response, 500, 'text/plain', 'fixture status 500\n');
    return send(response, 200, 'application/json', JSON.stringify(hackerNewsItem(match[1], match[2], id, p.origin)));
  }),
  route(READ, /^\/images\/(?:licensed|fail)\.png$/, (request, response) => send(response, 200, 'image/png', PNG)),
  route(READ, /^\/articles\/article\.html$/, (request, response, url, p) =>
    send(response, 200, 'text/html; charset=utf-8',
      `<!doctype html><html><head><title>${p.run} article</title></head><body><p>${p.run}-body Synthetic publisher article text.</p></body></html>\n`)),
  route(READ, /^\/reddit\//, (request, response) => {
    if (!hasBearer(request)) return send(response, 401, 'application/json', JSON.stringify({ error: 'unauthorized' }));
    return send(response, 404, 'text/plain', 'not found\n');
  }),
];

// The first route whose methods hold the method and whose pattern matches the path, with its match.
function findRoute(method, pathname) {
  for (const candidate of routes) {
    if (candidate.methods !== 'ANY' && !candidate.methods.includes(method)) continue;
    const match = pathname.match(candidate.pattern);
    if (match) return { route: candidate, match };
  }
  return null;
}

const server = http.createServer((request, response) => {
  // Close each connection after its response: a scenario process blocked by spawnSync must never reuse a connection
  // that this server has closed as idle (priitkustala/ai-news-backend#65).
  response.setHeader('Connection', 'close');
  const url = new URL(request.url ?? '/', 'http://fixtures.local');
  const p = { ...params(url), origin: `http://${request.headers.host ?? `localhost:${PORT}`}` };
  logRequest(request, url);
  if (url.pathname === '/entities/never-request.dtd') process.stdout.write('CANARY: /entities/never-request.dtd was requested\n');
  const found = findRoute(request.method, url.pathname);
  if (found) return void found.route.handler(request, response, url, p, found.match);
  if (request.method !== 'GET' && request.method !== 'HEAD') return send(response, 405, 'text/plain', 'method not allowed\n');
  return send(response, 404, 'text/plain', 'not found\n');
});

server.listen(PORT, () => process.stdout.write(`fixture feed server on port ${PORT}\n`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
