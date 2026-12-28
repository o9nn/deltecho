import { homedir } from 'os';
import { join } from 'path';
import { llmConfigFromEnv } from 'deep-tree-echo-core';
import type { CognitiveTierMode, OrchestratorConfig } from './orchestrator.js';

type Env = Record<string, string | undefined>;

const TIER_MODES: CognitiveTierMode[] = [
  'BASIC',
  'SYS6',
  'MEMBRANE',
  'CORESELF',
  'ADAPTIVE',
  'FULL',
];

/**
 * Build the orchestrator configuration from environment variables.
 *
 * Every variable is documented in .env.example. Where two names are listed, the
 * DEEP_TREE_ECHO_ one wins, and the short one is what the deployment files use.
 *
 * @throws when a variable has a value that cannot be used
 */
export function configFromEnv(env: Env = process.env): Partial<OrchestratorConfig> {
  // Compose files pass unset variables on as empty strings
  const text = (...names: string[]) => names.map((name) => env[name]).find(Boolean);

  const flag = (fallback: boolean, ...names: string[]) => {
    const value = text(...names)?.toLowerCase();
    if (value === undefined) return fallback;
    if (['true', '1', 'yes', 'on'].includes(value)) return true;
    if (['false', '0', 'no', 'off'].includes(value)) return false;
    throw new Error(`${names[0]} must be true or false, not "${value}"`);
  };

  const integer = (...names: string[]) => {
    const value = text(...names);
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value)) throw new Error(`${names[0]} must be a number, not "${value}"`);
    return Number(value);
  };

  const settings = (name: string): Record<string, string> | undefined => {
    const value = text(name);
    if (value === undefined) return undefined;
    try {
      return Object.fromEntries(
        Object.entries(JSON.parse(value) as object).map(([key, setting]) => [key, String(setting)])
      );
    } catch {
      throw new Error(`${name} must be a JSON object`);
    }
  };

  const tier = text('DEEP_TREE_ECHO_TIER_MODE')?.toUpperCase() as CognitiveTierMode | undefined;
  if (tier && !TIER_MODES.includes(tier)) {
    throw new Error(`DEEP_TREE_ECHO_TIER_MODE must be one of ${TIER_MODES.join(', ')}`);
  }

  const llm = llmConfigFromEnv(env) ?? undefined;
  const stateDir = text('DEEP_TREE_ECHO_STATE_DIR') ?? join(homedir(), '.deep-tree-echo');
  const under = (name: string, ...names: string[]) => text(...names) ?? join(stateDir, name);

  const ipcTcpPort = integer('DEEP_TREE_ECHO_IPC_TCP_PORT', 'IPC_TCP_PORT');
  const allowTools = flag(false, 'DEEP_TREE_ECHO_ENABLE_TOOLS');
  const enableDove9 = flag(true, 'DEEP_TREE_ECHO_ENABLE_DOVE9');
  const enableCoreSelf = flag(true, 'DEEP_TREE_ECHO_ENABLE_CORESELF');
  const botEmailAddress = text('DEEP_TREE_ECHO_BOT_EMAIL', 'DELTACHAT_EMAIL');
  const milterSocket = text('DEEP_TREE_ECHO_MILTER_SOCKET');
  const lmtpSocket = text('DEEP_TREE_ECHO_LMTP_SOCKET');

  return {
    llm,
    ...(tier && { cognitiveTierMode: tier }),
    thinkingIntervalMs: integer('DEEP_TREE_ECHO_THINKING_INTERVAL_MS'),
    stateDir: under('mind', 'MEMORY_STATE_DIR'),

    enableDeltaChat: flag(true, 'DEEP_TREE_ECHO_ENABLE_DELTACHAT'),
    enableDovecot: flag(true, 'DEEP_TREE_ECHO_ENABLE_DOVECOT'),
    enableIPC: flag(true, 'DEEP_TREE_ECHO_ENABLE_IPC'),
    enableScheduler: flag(true, 'DEEP_TREE_ECHO_ENABLE_SCHEDULER'),
    enableWebhooks: flag(true, 'DEEP_TREE_ECHO_ENABLE_WEBHOOKS'),
    enableDove9,
    processIncomingMessages: flag(true, 'DEEP_TREE_ECHO_PROCESS_MESSAGES'),
    defaultAccountId: integer('DEEP_TREE_ECHO_DEFAULT_ACCOUNT'),

    deltachat: {
      socketPath: text('DELTACHAT_RPC_SOCKET'),
      rpcServerPath: text('DELTACHAT_RPC_SERVER'),
      accountsPath: under('deltachat', 'DELTACHAT_DATA_DIR'),
      login: {
        email: text('DELTACHAT_EMAIL'),
        password: text('DELTACHAT_PASSWORD'),
        qr: text('DELTACHAT_QR'),
        displayName: text('DELTACHAT_NAME'),
        settings: settings('DELTACHAT_SETTINGS'),
      },
    },

    dovecot: {
      ...(botEmailAddress && { botEmailAddress }),
      ...(milterSocket && { milterSocket }),
      ...(lmtpSocket && { lmtpSocket, enableLMTP: true }),
    },

    ipc: {
      storagePath: join(stateDir, 'ipc'),
      ...(text('DEEP_TREE_ECHO_IPC_PATH', 'IPC_SOCKET_PATH') && {
        socketPath: text('DEEP_TREE_ECHO_IPC_PATH', 'IPC_SOCKET_PATH'),
      }),
      ...(ipcTcpPort !== undefined && {
        useTcp: true,
        tcpPort: ipcTcpPort,
        tcpHost: text('DEEP_TREE_ECHO_IPC_TCP_HOST', 'IPC_TCP_HOST') ?? '127.0.0.1',
      }),
    },

    webhooks: {
      port: integer('DEEP_TREE_ECHO_WEBHOOK_PORT', 'WEBHOOK_PORT') ?? 3000,
      ...(text('WEBHOOK_CORS_ORIGINS') && {
        corsOrigins: text('WEBHOOK_CORS_ORIGINS')!
          .split(',')
          .map((origin) => origin.trim()),
      }),
    },

    dove9: {
      enabled: enableDove9,
      enableTriadicLoop: flag(true, 'DEEP_TREE_ECHO_ENABLE_TRIADIC'),
      ...(botEmailAddress && { botEmailAddress }),
    },

    ...(llm?.apiKey && {
      doubleMembrane: {
        llmProviders: {
          [llm.provider === 'anthropic' ? 'anthropic' : 'openai']: {
            apiKey: llm.apiKey,
            model: llm.model,
            baseUrl: llm.apiEndpoint.replace(/\/(chat\/completions|messages)$/, ''),
          },
        },
      },
    }),

    enableAutonomyPipeline: flag(
      true,
      'DEEP_TREE_ECHO_ENABLE_AUTONOMY',
      'ENABLE_AUTONOMY_PIPELINE'
    ),
    enableCoreSelf,
    autonomyPipeline: {
      enablePerception: flag(
        true,
        'DEEP_TREE_ECHO_ENABLE_PERCEPTION',
        'ENABLE_PROACTIVE_PERCEPTION'
      ),
      enablePlanning: flag(true, 'DEEP_TREE_ECHO_ENABLE_PLANNING'),
      enableExecution: flag(true, 'DEEP_TREE_ECHO_ENABLE_EXECUTION'),
      enableVectorMemory: flag(true, 'DEEP_TREE_ECHO_ENABLE_VECTOR_MEMORY'),
      enableConsolidation: flag(true, 'DEEP_TREE_ECHO_ENABLE_CONSOLIDATION'),
      enableEchobeats: flag(true, 'DEEP_TREE_ECHO_ENABLE_ECHOBEATS', 'ENABLE_ECHOBEATS'),
      echobeatsCycleInterval: integer('ECHOBEATS_INTERVAL_MS') ?? 2000,
      enableCoreSelf,
      // Plans are made from what people write to the bot. Letting them reach a
      // shell, the filesystem or the network is a decision for the operator.
      tools: {
        enableShell: allowTools,
        enableFilesystem: allowTools,
        enableHttp: allowTools,
        enableMcp: allowTools,
      },
      coreSelf: {
        lucy: {
          baseUrl:
            text('DEEP_TREE_ECHO_LUCY_ENDPOINT', 'LUCY_BASE_URL') ?? 'http://localhost:8081',
          modelName: text('DEEP_TREE_ECHO_LUCY_MODEL', 'LUCY_MODEL_NAME') ?? 'lucy-dte',
        },
        identity: {
          persistPath: join(under('identity', 'IDENTITY_STATE_DIR'), 'identity.json'),
        },
      },
      storagePath: under('memory', 'DEEP_TREE_ECHO_STORAGE_PATH'),
      // The planner speaks OpenAI's and Anthropic's formats
      ...(llm?.apiKey && {
        planner: {
          apiKey: llm.apiKey,
          apiEndpoint: llm.apiEndpoint,
          model: llm.model,
          provider: llm.provider === 'anthropic' ? 'anthropic' : 'openai',
        },
      }),
      embedding: {
        provider:
          (text('DEEP_TREE_ECHO_EMBEDDING_PROVIDER') as 'openai' | 'ollama' | 'local') ?? 'local',
        apiKey: text('DEEP_TREE_ECHO_EMBEDDING_API_KEY', 'OPENAI_API_KEY') ?? '',
      },
    },
  };
}
