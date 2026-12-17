// 39-AC-2a to 39-AC-2d (scenarios, @surface-job, project api): priitkustala/ai-news-backend#39, criterion AC-2.
// Approved settlement 227 of 2026-12-16: new ordinary words in the global category rules
// (src/process/category-rules.ts) and other default categories for openai-news and huggingface-blog
// (config/sources.json). The rows call the built category step (dist/process/category.js, after npm run build)
// on invented titles and need no stack.
// 39-AC-2a: every new word gives its category to a title that holds it, and not to a title that holds it only
// inside another word or not at all.
// 39-AC-2b: every changed default is the category of a title of that source that no rule matches, and a title
// that a rule matches takes that rule's category.
// 39-AC-2c: a title with a new word and a word of another category takes the first rule in order, unless the
// other category is one of the source's defaults.
// 39-AC-2d: the titles of fixtures/feeds/categories.xml keep the categories the scenario AC-05 depends on.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';
import { repositoryRoot } from '../../support/env';
import { committedSources } from '../../support/data';

type CategorySource = { default_categories: readonly string[] | null };
type Categorise = (source: CategorySource, title: string) => { category: string; method: string };

async function builtCategorise(): Promise<Categorise> {
  const file = path.join(repositoryRoot(), 'dist', 'process', 'category.js');
  expect(fs.existsSync(file), `prerequisite: ${file} is built (npm run build)`).toBe(true);
  const module = (await import(pathToFileURL(file).href)) as { categorise?: Categorise };
  expect(typeof module.categorise, 'prerequisite: the built module exports categorise').toBe('function');
  return module.categorise as Categorise;
}

function committedSource(id: string): CategorySource {
  const row = committedSources().find((s) => s.id === id);
  expect(row, `prerequisite: config/sources.json has the row ${id}`).toBeDefined();
  return row as unknown as CategorySource;
}

// A source with no default category: a title takes a rule's category or Other.
const NO_DEFAULTS: CategorySource = { default_categories: null };

const NEW_WORDS = [
  { word: 'election', category: 'policy', takes: 'ExampleCo warns of election risks for AI tools', not: 'ExampleCo improves its AI selection tool' },
  { word: 'midterm', category: 'policy', takes: 'ExampleCo braces for the midterm vote', not: 'ExampleCo AI tutor helps students in the mid term' },
  { word: 'midterms', category: 'policy', takes: 'ExampleCo staff chat about the midterms over lunch', not: 'ExampleCo AI helps students revise for mid-terms' },
  { word: 'science', category: 'research', takes: 'ExampleCo applies AI to materials science', not: 'ExampleCo builds AI for neuroscience labs' },
  { word: 'can now', category: 'releases', takes: 'ExampleBot can now read your calendar', not: 'ExampleCo says you can book a demo now' },
  { word: 'models', category: 'releases', takes: 'ExampleCo shares two small models for phones', not: 'ExampleCo remodels its AI office' },
];

const CHANGED_DEFAULTS = [
  {
    source: 'openai-news',
    defaults: ['business', 'releases'],
    noRule: 'ExampleCo grows its support team with ExampleTool',
    rule: { title: 'A paper on how ExampleModel plans its answers', category: 'research' },
  },
  {
    source: 'huggingface-blog',
    defaults: ['research', 'releases', 'business'],
    noRule: 'ExampleKit: structured fields from any document',
    rule: { title: 'ExampleCo startup raises funding for its AI tools', category: 'business' },
  },
];

test(
  '39-AC-2a: every new word gives its category to a title that holds it and not to one that does not',
  { tag: ['@journey-ingest', '@surface-job', '@story-39'] },
  async () => {
    // Given: the built category step and, for every new word, a title that holds it and one that does not
    const categorise = await builtCategorise();
    expect(NEW_WORDS.length, 'prerequisite: the table of new words is not empty').toBeGreaterThan(0);

    for (const { word, category, takes, not } of NEW_WORDS) {
      // When: each title is categorised for a source with no default category
      // Then: the title with the word takes its category by keyword, the other one is in Other
      expect(categorise(NO_DEFAULTS, takes), `Then: "${word}" gives ${category}`).toEqual({ category, method: 'keyword' });
      expect(categorise(NO_DEFAULTS, not), `Then: a title without "${word}" is not ${category}`).toEqual({ category: 'other', method: 'none' });
    }
  },
);

test(
  '39-AC-2b: every changed default is the category of a title no rule matches, and a rule still wins elsewhere',
  { tag: ['@journey-ingest', '@surface-job', '@story-39'] },
  async () => {
    // Given: the built category step and the committed rows of the sources whose defaults changed
    const categorise = await builtCategorise();
    expect(CHANGED_DEFAULTS.length, 'prerequisite: the table of changed defaults is not empty').toBeGreaterThan(0);

    for (const { source, defaults, noRule, rule } of CHANGED_DEFAULTS) {
      const row = committedSource(source);
      // When: a title that no rule matches is categorised
      // Then: it takes the new default
      expect(categorise(row, noRule), `Then: ${source} gives an unmatched title ${defaults[0]}`).toEqual({
        category: defaults[0],
        method: 'source-default',
      });
      // When: a title that a rule matches is categorised
      // Then: it takes that rule's category, not the default
      expect(categorise(row, rule.title), `Then: a rule gives ${rule.category} on ${source}`).toEqual({
        category: rule.category,
        method: 'keyword',
      });
      // Then: the committed row carries exactly the new defaults
      expect(row.default_categories, `Then: the defaults of ${source}`).toEqual(defaults);
    }
  },
);

test(
  '39-AC-2c: a title with a new word and a word of another category takes the first rule unless a default decides',
  { tag: ['@journey-ingest', '@surface-job', '@story-39'] },
  async () => {
    // Given: the built category step and a title with the new policy word midterms and the business word raises
    const categorise = await builtCategorise();
    const title = 'ExampleCo raises money ahead of the midterms';

    // When: it is categorised for a source with no default category
    // Then: policy wins, because policy is tried before business
    expect(categorise(NO_DEFAULTS, title), 'Then: policy is the first matching rule').toEqual({ category: 'policy', method: 'keyword' });

    // When: it is categorised for techcrunch-ai, whose defaults list business
    // Then: business wins, because a matching rule that is one of the source's defaults comes first
    const techcrunch = committedSource('techcrunch-ai');
    expect(techcrunch.default_categories, 'prerequisite: techcrunch-ai lists business').toContain('business');
    expect(categorise(techcrunch, title), 'Then: the listed default business wins').toEqual({ category: 'business', method: 'keyword' });
  },
);

test(
  '39-AC-2d: the titles of the categories fixture feed keep their categories',
  { tag: ['@journey-ingest', '@surface-job', '@story-39'] },
  async () => {
    // Given: the built category step and the titles of fixtures/feeds/categories.xml with an invented run marker
    const categorise = await builtCategorise();
    const xml = fs.readFileSync(path.join(repositoryRoot(), 'fixtures', 'feeds', 'categories.xml'), 'utf8');
    const titles = [...xml.matchAll(/<item><title>([^<]*)<\/title>/g)].map((m) => m[1].replaceAll('{{run}}', 'run39'));
    expect(titles.length, 'prerequisite: the fixture feed has its six item titles').toBe(6);

    // When: each title is categorised for a source with no default category, as the fixture source of AC-05
    // Then: the categories are releases, research, policy, business, other and releases
    expect(titles.map((title) => categorise(NO_DEFAULTS, title).category)).toEqual([
      'releases',
      'research',
      'policy',
      'business',
      'other',
      'releases',
    ]);
  },
);
