/**
 * Asks each core of the triadic architecture one question.
 *
 * Run it from the root of the repository, with OPENAI_API_KEY or
 * ANTHROPIC_API_KEY set:
 *   npx tsx examples/basic-llm-usage.ts
 */

import { CognitiveFunction, createService } from './service.js';

const QUESTIONS: Array<[CognitiveFunction, string, string]> = [
  [
    CognitiveFunction.COGNITIVE_CORE,
    'Cognitive Core (Logical Reasoning)',
    'Analyze the key factors that determine the success of an AI startup.',
  ],
  [
    CognitiveFunction.AFFECTIVE_CORE,
    'Affective Core (Emotional Understanding)',
    'How might employees feel about a sudden shift to fully remote work?',
  ],
  [
    CognitiveFunction.RELEVANCE_CORE,
    'Relevance Core (Integration & Salience)',
    'Given limited resources, what should a new AI company prioritize first?',
  ],
];

async function main() {
  const service = createService();

  for (const [cognitiveFunction, title, question] of QUESTIONS) {
    console.log(`── ${title}\n${question}\n`);
    const response = await service.generate(cognitiveFunction, question);
    console.log(`${response.content}\n[${response.usage?.totalTokens ?? '?'} tokens]\n`);
  }

  console.log('── The same, word by word');
  await service.generateStream(
    CognitiveFunction.GENERAL,
    'Describe yourself in one sentence.',
    ({ content }) => process.stdout.write(content)
  );
  console.log('\n');

  const health = await service.getHealthStatus();
  const { provider, isHealthy, latencyMs } = health.get(CognitiveFunction.GENERAL)!;
  console.log(`${provider} is ${isHealthy ? 'healthy' : 'not available'} (${latencyMs} ms)`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
