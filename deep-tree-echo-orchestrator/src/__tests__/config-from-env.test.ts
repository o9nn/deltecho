import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { configFromEnv } from '../config-from-env.js';

const root = join(process.cwd(), '..');
const read = (file: string) => readFileSync(join(root, file), 'utf-8');

/** Record which variables the configuration looks at */
function variablesRead(): Set<string> {
  const seen = new Set<string>();
  const env = new Proxy({} as Record<string, string>, {
    get: (_target, name: string) => {
      seen.add(name);
      return undefined;
    },
  });
  configFromEnv(env);
  // These are only read once the preceding ones select them
  for (const provider of ['openai', 'anthropic', 'openrouter', 'ollama']) {
    configFromEnv(
      new Proxy({} as Record<string, string>, {
        get: (_target, name: string) => {
          seen.add(name);
          return name === 'DEEP_TREE_ECHO_LLM_PROVIDER' ? provider : undefined;
        },
      })
    );
  }
  ['IPC_TCP_HOST', 'DEEP_TREE_ECHO_IPC_TCP_HOST'].forEach((name) => seen.add(name));
  return seen;
}

describe('configFromEnv', () => {
  it('starts with nothing set, with tools off and no model', () => {
    const config = configFromEnv({});
    expect(config.llm).toBeUndefined();
    expect(config.webhooks?.port).toBe(3000);
    expect(config.autonomyPipeline?.tools).toEqual({
      enableShell: false,
      enableFilesystem: false,
      enableHttp: false,
      enableMcp: false,
    });
    expect(config.autonomyPipeline?.planner).toBeUndefined();
  });

  it('treats empty strings as unset, as Compose passes them', () => {
    const config = configFromEnv({ OPENAI_API_KEY: '', DELTACHAT_EMAIL: '', WEBHOOK_PORT: '' });
    expect(config.llm).toBeUndefined();
    expect(config.webhooks?.port).toBe(3000);
    expect(config.dovecot).toEqual({});
  });

  it('gives the model to every part that can use one', () => {
    const config = configFromEnv({ ANTHROPIC_API_KEY: 'a' });
    expect(config.llm).toMatchObject({ provider: 'anthropic', apiKey: 'a' });
    expect(config.autonomyPipeline?.planner).toMatchObject({ provider: 'anthropic', apiKey: 'a' });
    expect(config.doubleMembrane?.llmProviders?.anthropic).toMatchObject({
      apiKey: 'a',
      baseUrl: 'https://api.anthropic.com/v1',
    });
  });

  it('keeps all state under one directory', () => {
    const config = configFromEnv({ DEEP_TREE_ECHO_STATE_DIR: '/data' });
    expect(config.stateDir).toBe('/data/mind');
    expect(config.deltachat?.accountsPath).toBe('/data/deltachat');
    expect(config.autonomyPipeline?.storagePath).toBe('/data/memory');
    expect(config.ipc?.storagePath).toBe('/data/ipc');
    expect(config.autonomyPipeline?.coreSelf?.identity?.persistPath).toBe(
      '/data/identity/identity.json'
    );
  });

  it('listens for IPC on TCP only when given a port, and then only locally', () => {
    expect(configFromEnv({}).ipc?.useTcp).toBeUndefined();
    expect(configFromEnv({ IPC_TCP_PORT: '9876' }).ipc).toMatchObject({
      useTcp: true,
      tcpPort: 9876,
      tcpHost: '127.0.0.1',
    });
  });

  it.each([
    ['WEBHOOK_PORT', 'http'],
    ['DEEP_TREE_ECHO_ENABLE_DOVE9', 'maybe'],
  ])('rejects an unusable %s', (name, value) => {
    expect(() => configFromEnv({ [name]: value })).toThrow(value);
  });

  // The deployment files once set a dozen variables that nothing read
  it.each(['deploy/docker/docker-compose.yml', 'deploy/scripts/deploy-vm.sh', '.env.example'])(
    '%s sets no variable that is ignored',
    (file) => {
      const known = variablesRead();
      const usedElsewhere =
        /^(NODE_ENV|LOG_LEVEL|POSTGRES_\w+|LUCY_(PORT|CTX_SIZE|THREADS|BATCH_SIZE|MAX_PREDICT|PARALLEL|MODEL_URL)|ORCHESTRATOR_PORT|GGML_\w+)$/;
      const pattern = file.endsWith('.sh')
        ? /^Environment=(\w+)=/gm
        : file.endsWith('.yml')
          ? /^ {6}(?:- )?([A-Z][A-Z0-9_]+)[=:]/gm
          : /^#? ?([A-Z][A-Z0-9_]+)=/gm;
      const set = [...read(file).matchAll(pattern)].map((match) => match[1]);
      expect(set.length).toBeGreaterThan(3);
      expect(set.filter((name) => !known.has(name) && !usedElsewhere.test(name))).toEqual([]);
    }
  );
});
