/**
 * What the examples share: a UnifiedLLMService set up from the environment.
 *
 * - OPENAI_API_KEY or ANTHROPIC_API_KEY: which service to use, and your key
 * - LLM_MODEL (optional): another model than the usual one
 * - LLM_BASE_URL (optional): another server that speaks the same protocol
 */

import {
  CognitiveFunction,
  UnifiedLLMService,
} from '../deep-tree-echo-core/src/cognitive/UnifiedLLMService.js';

export { CognitiveFunction, UnifiedLLMService };

interface Options {
  /** Use a cheaper model, for examples that ask many questions */
  cheap?: boolean;
}

export function createService({ cheap = false }: Options = {}): UnifiedLLMService {
  const { OPENAI_API_KEY, ANTHROPIC_API_KEY, LLM_MODEL, LLM_BASE_URL } = process.env;
  if (!OPENAI_API_KEY && !ANTHROPIC_API_KEY) {
    console.error('Please set OPENAI_API_KEY or ANTHROPIC_API_KEY, for example:');
    console.error('  export ANTHROPIC_API_KEY="sk-ant-..."');
    process.exit(1);
  }

  const [provider, apiKey, model] = OPENAI_API_KEY
    ? ['openai', OPENAI_API_KEY, cheap ? 'gpt-4o-mini' : 'gpt-4o']
    : ['anthropic', ANTHROPIC_API_KEY!, cheap ? 'claude-haiku-5-5' : 'claude-opus-5-6'];
  console.log(`Using ${provider}\n`);

  // Each cognitive function can have a provider and a model of its own
  const service = new UnifiedLLMService();
  for (const cognitiveFunction of Object.values(CognitiveFunction)) {
    service.configure(cognitiveFunction, {
      provider,
      apiKey,
      model: LLM_MODEL || model,
      baseUrl: LLM_BASE_URL,
    });
  }
  return service;
}
