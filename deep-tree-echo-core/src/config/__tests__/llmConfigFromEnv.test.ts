import { llmConfigFromEnv } from '../ProductionConfig';
import { LLMService } from '../../cognitive/LLMService';

describe('llmConfigFromEnv', () => {
  it('returns null when nothing is configured', () => {
    expect(llmConfigFromEnv({})).toBeNull();
  });

  it.each([
    [{ OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'a' }, 'openai', 'api.openai.com', 'o'],
    [{ ANTHROPIC_API_KEY: 'a' }, 'anthropic', 'api.anthropic.com', 'a'],
    [{ OPENROUTER_API_KEY: 'r' }, 'custom', 'openrouter.ai', 'r'],
    [{ OLLAMA_BASE_URL: 'http://box:11434/' }, 'ollama', 'http://box:11434/v1/chat', ''],
    [
      { OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'a', DEEP_TREE_ECHO_LLM_PROVIDER: 'anthropic' },
      'anthropic',
      'api.anthropic.com',
      'a',
    ],
    [{ DEEP_TREE_ECHO_LLM_API_KEY: 'd' }, 'openai', 'api.openai.com', 'd'],
    [
      { OPENAI_API_KEY: 'o', OPENAI_API_BASE: 'https://proxy.example/v1/' },
      'openai',
      'https://proxy.example/v1/chat/completions',
      'o',
    ],
  ])('%j uses %s', (env, provider, endpoint, apiKey) => {
    const config = llmConfigFromEnv(env)!;
    expect(config).toMatchObject({ provider, apiKey });
    expect(config.apiEndpoint).toContain(endpoint);
  });

  it('yields a usable service for a local endpoint with no key', () => {
    const service = new LLMService();
    service.setConfig(
      llmConfigFromEnv({
        DEEP_TREE_ECHO_LLM_ENDPOINT: 'http://localhost:8081/v1/chat/completions',
      })!
    );
    expect(service.getActiveFunctions()).toHaveLength(1);
  });

  it('rejects an unknown provider by name', () => {
    expect(() => llmConfigFromEnv({ DEEP_TREE_ECHO_LLM_PROVIDER: 'hal' })).toThrow(/hal/);
  });
});
