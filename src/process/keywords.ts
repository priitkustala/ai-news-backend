// The AI relevance list of the job module `process` (priitkustala/ai-news-backend#2, S-03;
// Locked B-04, W4 section 6 step 3). Source code, not configuration: a change to the list
// is a code change reviewed in a pull request (brief 03, Configuration and tripwire files).

// A keyword matches as a whole word or phrase (no letter or digit directly before or after
// it). Acronyms match in their written case only, so `AI` never matches "ai" inside a run
// marker or a word such as "said"; phrases match in any case.
export type Keyword = { term: string; caseSensitive: boolean };

const acronym = (term: string): Keyword => ({ term, caseSensitive: true });
const phrase = (term: string): Keyword => ({ term, caseSensitive: false });

export const AI_KEYWORDS: readonly Keyword[] = [
  acronym('AI'),
  acronym('AIs'),
  acronym('A.I.'),
  acronym('AGI'),
  acronym('LLM'),
  acronym('LLMs'),
  acronym('GPT'),
  acronym('NLP'),
  phrase('artificial intelligence'),
  phrase('machine learning'),
  phrase('deep learning'),
  phrase('reinforcement learning'),
  phrase('neural network'),
  phrase('neural networks'),
  phrase('language model'),
  phrase('language models'),
  phrase('foundation model'),
  phrase('foundation models'),
  phrase('diffusion model'),
  phrase('diffusion models'),
  phrase('open-weights'),
  phrase('open-weight'),
  phrase('open weights'),
  phrase('chatbot'),
  phrase('chatbots'),
  phrase('ChatGPT'),
  phrase('OpenAI'),
  phrase('Anthropic'),
  phrase('DeepMind'),
  phrase('Hugging Face'),
  phrase('computer vision'),
  phrase('natural language processing'),
  phrase('agentic'),
];
