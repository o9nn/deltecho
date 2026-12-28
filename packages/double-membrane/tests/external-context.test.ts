import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DoubleMembrane } from '../src/DoubleMembrane';

let membrane: DoubleMembrane;
let prompts: string[];

beforeEach(async () => {
  prompts = [];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    prompts.push(init.body);
    return new Response(
      JSON.stringify({
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: `reply ${prompts.length}` },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    );
  });
  membrane = new DoubleMembrane({ preferNativeProcessing: false });
  membrane
    .getCoordinator()
    .getOuterMembrane()
    .updateProviderConfig('anthropic', { apiKey: 'k', enabled: true });
  await membrane.start();
});

afterEach(() => {
  membrane.stop();
  vi.unstubAllGlobals();
});

it('gives an outside model the context, and never one conversation the reply to another', async () => {
  const ask = (context: string) => membrane.chat("What's my name?", { context });
  expect(await ask('user: I am Ada')).toBe('reply 1');
  expect(await ask('user: I am Bob')).toBe('reply 2');
  expect(prompts[0]).toContain('I am Ada');
  expect(prompts[1]).not.toContain('Ada');
});
