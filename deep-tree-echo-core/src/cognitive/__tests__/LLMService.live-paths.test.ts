/**
 * These tests pin the contract that the LLM service never fabricates content:
 * each method must either return what a model said or say plainly that it could not.
 */
import { LLMService, CognitiveFunctionType } from '../LLMService';

type Call = { url: string; headers: Record<string, string>; body: any };

const ANTHROPIC = 'https://api.anthropic.com/v1/messages';
const OPENAI = 'https://api.openai.com/v1/chat/completions';

const openai = (content: string) => ({ choices: [{ message: { content } }] });
const claude = (text: string, extra: object = {}) => ({
  content: [
    { type: 'thinking', thinking: '' },
    { type: 'text', text },
  ],
  stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 4 },
  ...extra,
});

function stubFetch(responder: (call: Call) => { status?: number; json: unknown }): Call[] {
  const calls: Call[] = [];
  global.fetch = (async (url: string, init: any) => {
    const call = { url, headers: init.headers, body: JSON.parse(init.body) };
    calls.push(call);
    const { status = 200, json } = responder(call);
    return {
      ok: status < 400,
      status,
      json: async () => json,
      text: async () => JSON.stringify(json),
    };
  }) as any;
  return calls;
}

describe('LLMService live paths', () => {
  let service: LLMService;
  beforeEach(() => {
    service = new LLMService();
  });

  describe('Anthropic request/response shape', () => {
    beforeEach(() => service.setConfig({ apiKey: 'k', apiEndpoint: ANTHROPIC, model: undefined }));

    it('reads the text block even when a thinking block comes first', async () => {
      stubFetch(() => ({ json: claude('hello') }));
      expect(await service.generateResponse('hi')).toBe('hello');
    });

    it('sends no sampling parameters and defaults to a served model', async () => {
      const calls = stubFetch(() => ({ json: claude('ok') }));
      await service.generateResponse('hi');
      expect(calls[0].body).not.toHaveProperty('temperature');
      expect(calls[0].body).not.toHaveProperty('top_p');
      expect(calls[0].body.model).toBe('claude-opus-5-6');
    });

    it('leaves room for thinking on top of the requested answer length', async () => {
      const calls = stubFetch(() => ({ json: claude('ok') }));
      service.setConfig({ maxTokens: 500 });
      await service.generateResponse('hi');
      expect(calls[0].body.max_tokens).toBeGreaterThan(500);
    });

    it('reports a refusal instead of returning an empty reply', async () => {
      stubFetch(() => ({ json: { content: [], stop_reason: 'refusal', usage: {} } }));
      expect(await service.generateResponse('hi')).toMatch(/declined/i);
    });
  });

  it('works with a keyless local endpoint', async () => {
    service.setConfig({ apiEndpoint: 'http://localhost:11434/v1/chat/completions', model: 'x' });
    const calls = stubFetch(() => ({ json: openai('local') }));
    expect(await service.generateResponse('hi')).toBe('local');
    expect(calls[0].headers).not.toHaveProperty('Authorization');
  });

  it('says so when the API fails rather than inventing an answer', async () => {
    service.setConfig({ apiKey: 'k', apiEndpoint: OPENAI });
    stubFetch(() => ({ status: 500, json: { error: 'secret detail' } }));
    const reply = await service.generateResponse('What is 2+2?');
    expect(reply).toMatch(/couldn't reach/i);
    expect(reply).not.toContain('secret detail');
    expect(reply).not.toMatch(/here's my response/i);
  });

  it('integrates parallel cores by asking a model to synthesise them', async () => {
    for (const f of [CognitiveFunctionType.COGNITIVE_CORE, CognitiveFunctionType.AFFECTIVE_CORE]) {
      service.setFunctionConfig(f, { apiKey: 'k', apiEndpoint: OPENAI });
    }
    const calls = stubFetch((c) => {
      const last = c.body.messages[c.body.messages.length - 1].content;
      if (last.includes('LOGIC') && last.includes('FEELING')) return { json: openai('SYNTHESIS') };
      return {
        json: openai(c.body.messages[0].content.includes('Affective') ? 'FEELING' : 'LOGIC'),
      };
    });
    const result = await service.generateFullParallelResponse('hi');
    expect(result.integratedResponse).toBe('SYNTHESIS');
    expect(calls).toHaveLength(3);
  });

  it('keeps the strongest single perspective when synthesis fails', async () => {
    for (const f of [CognitiveFunctionType.COGNITIVE_CORE, CognitiveFunctionType.AFFECTIVE_CORE]) {
      service.setFunctionConfig(f, { apiKey: 'k', apiEndpoint: OPENAI });
    }
    let n = 0;
    stubFetch(() => (++n > 2 ? { status: 500, json: {} } : { json: openai('LOGIC') }));
    expect((await service.generateFullParallelResponse('hi')).integratedResponse).toBe('LOGIC');
  });

  it('returns the model reflection, not a canned one', async () => {
    service.setConfig({ apiKey: 'k', apiEndpoint: OPENAI });
    const calls = stubFetch(() => ({ json: openai('Revised Personality: braver') }));
    expect(await service.generateReflection('reflect please')).toBe('Revised Personality: braver');
    expect(calls[0].body.messages[1].content).toContain('reflect please');
  });

  it('evaluates content from the model verdict', async () => {
    service.setFunctionConfig(CognitiveFunctionType.CONTENT_EVALUATION, {
      apiKey: 'k',
      apiEndpoint: OPENAI,
    });
    stubFetch(() => ({
      json: openai(
        'Sure:\n{"isSensitive":true,"category":"violence","explanation":"threat","recommendedAction":"de_escalate"}'
      ),
    }));
    expect(await service.evaluateContent('...')).toEqual({
      isSensitive: true,
      category: 'violence',
      explanation: 'threat',
      recommendedAction: 'de_escalate',
    });
  });

  it('is cautious when the verdict cannot be read', async () => {
    service.setFunctionConfig(CognitiveFunctionType.CONTENT_EVALUATION, {
      apiKey: 'k',
      apiEndpoint: OPENAI,
    });
    stubFetch(() => ({ json: openai('no json here') }));
    expect((await service.evaluateContent('...')).isSensitive).toBe(true);
  });

  it('analyses a message from model output', async () => {
    service.setConfig({ apiKey: 'k', apiEndpoint: OPENAI });
    stubFetch(() => ({
      json: openai(
        '{"sentiment":"positive","topics":["tea"],"complexity":0.2,"intentClass":"chat"}'
      ),
    }));
    const result = await service.analyzeMessage('I love tea');
    expect(result).toMatchObject({ sentiment: 'positive', topics: ['tea'], intentClass: 'chat' });
  });

  it.each([
    [ANTHROPIC, claude('a cat'), 'source'],
    [OPENAI, openai('a cat'), 'image_url'],
  ])('sends the image to %s', async (apiEndpoint, json, key) => {
    service.setConfig({ apiKey: 'k', apiEndpoint });
    const calls = stubFetch(() => ({ json }));
    expect(await service.analyzeImage('data:image/png;base64,AAAA')).toBe('a cat');
    const user = calls[0].body.messages.find((m: any) => m.role === 'user');
    expect(user.content.some((part: any) => key in part)).toBe(true);
  });
});
