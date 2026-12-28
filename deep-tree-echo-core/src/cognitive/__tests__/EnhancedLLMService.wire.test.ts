import { EnhancedLLMService, LLMConfig } from '../EnhancedLLMService';

const service = (provider: LLMConfig['provider'], streaming = true) =>
  new EnhancedLLMService({ provider, apiKey: 'k', model: 'm', streaming });

/** Serve `body` in small chunks so that lines are split across reads */
function serve(body: string): any[] {
  const requests: any[] = [];
  global.fetch = (async (_url: string, init: any) => {
    requests.push(JSON.parse(init.body));
    const bytes = new TextEncoder().encode(body);
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
          controller.close();
        },
      })
    );
  }) as any;
  return requests;
}

async function collect(stream: AsyncGenerator<string>): Promise<string[]> {
  const pieces: string[] = [];
  for await (const piece of stream) pieces.push(piece);
  return pieces;
}

describe('EnhancedLLMService wire formats', () => {
  it('streams OpenAI-style events', async () => {
    const requests = serve(
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: {"choices":[{"delta":{"content":"Hé"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]\n\n'
    );
    expect(await collect(service('openai').completeStream([]))).toEqual(['Hé', 'llo']);
    expect(requests[0].stream).toBe(true);
  });

  it('streams Anthropic text and skips thinking', async () => {
    serve(
      [
        '{"type":"message_start","message":{"content":[]}}',
        '{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}',
        '{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
        '{"type":"message_delta","delta":{"stop_reason":"end_turn"}}',
      ]
        .map((json) => `event: x\ndata: ${json}\n\n`)
        .join('')
    );
    expect(await collect(service('anthropic').completeStream([]))).toEqual(['Hi']);
  });

  it('streams Ollama lines, including one without a final newline', async () => {
    serve('{"message":{"content":"a"},"done":false}\n{"message":{"content":"b"},"done":true}');
    expect(await collect(service('ollama').completeStream([]))).toEqual(['a', 'b']);
  });

  it('raises an error sent mid-stream', async () => {
    serve('data: {"type":"error","error":{"message":"overloaded"}}\n\n');
    await expect(collect(service('anthropic').completeStream([]))).rejects.toThrow('overloaded');
  });

  it('reads Claude replies that start with thinking and sends no sampling parameters', async () => {
    const requests = serve(
      '{"model":"m","stop_reason":"end_turn","content":[{"type":"thinking","thinking":""},{"type":"text","text":"yes"}]}'
    );
    expect((await service('anthropic', false).complete([])).content).toBe('yes');
    expect(requests[0]).not.toHaveProperty('temperature');
  });
});
