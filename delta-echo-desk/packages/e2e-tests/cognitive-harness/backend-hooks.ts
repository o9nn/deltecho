/**
 * Hooks of the cognitive harness that use the real orchestrator behind the page
 * (tests/cognitive-harness/backend.mjs in the root of the repository), and the
 * real model services of deep-tree-echo-core in the page.
 *
 * The language model that these talk to is a stand-in, which answers with what
 * it was asked and rejects what OpenAI and Claude would reject.
 */
import {
  CognitiveFunctionType,
  LLMService,
} from '../../../../deep-tree-echo-core/src/cognitive/LLMService.js'
import {
  createProvider,
  getRegisteredProviders,
} from '../../../../deep-tree-echo-core/src/cognitive/providers/index.js'

import {
  MODEL_RETRIES,
  MODEL_TIMEOUT_MS,
} from '../../../../deep-tree-echo-core/src/cognitive/providers/model-fetch.js'

export async function backend<T>(
  method: string,
  ...params: unknown[]
): Promise<T> {
  const response = await fetch('/backend', {
    method: 'POST',
    body: JSON.stringify({ method, params }),
  })
  const { result, error } = await response.json()
  if (error) throw new Error(error)
  return result
}

const ipc = <T>(type: string, payload?: unknown) =>
  backend<T>('ipcRequest', type, payload)

const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length

/** Distinguishes what a test asked from what others did */
let questions = 0
const newQuestion = () => `question-${Date.now()}-${++questions}`

interface ModelRequest {
  problems: string[]
  body: { messages: { role: string; content: string }[] }
}

// ── The language model ───────────────────────────────────────────────────────

export async function createLlmHooks() {
  const modelUrl = await backend<string>('modelUrl')
  const service = (config: { apiKey: string; apiEndpoint?: string }) => {
    const llm = new LLMService()
    llm.setConfig({ apiEndpoint: `${modelUrl}/chat/completions`, ...config })
    return llm
  }
  const llm = service({ apiKey: 'harness' })
  const provider = (name: string) => {
    const found = createProvider(name, 'harness', modelUrl)
    if (!found) throw new Error(`No provider ${name}`)
    return found
  }
  const requestsWith = (text: string) =>
    backend<ModelRequest[]>('modelRequests', text)
  /** What the orchestrator tells the model when someone asks something */
  const promptFor = async (question: string, conversationId: number) => {
    await backend('respond', question, conversationId)
    const requests = await requestsWith(question)
    return requests.map(({ body }) => JSON.stringify(body.messages)).join()
  }

  return {
    isAvailable: async () => (await provider('openai').checkHealth()).isHealthy,
    async getState() {
      const question = newQuestion()
      const answer = await llm.generateResponse(question)
      return {
        initialized: true,
        provider: provider('openai').getName(),
        modelId: 'gpt-harness',
        available: answer.includes(question),
      }
    },
    getAvailableProviders: async () => getRegisteredProviders(),
    async getProviderConfig(name: string) {
      const question = newQuestion()
      if (name === 'ollama') {
        // A server on this computer, which needs no key
        const answer = await service({ apiKey: '' }).generateResponse(question)
        return {
          supported: answer.includes(question),
          models: ['llama2'],
          defaultModel: 'llama2',
          localOnly: true,
        }
      }
      const models = await provider(name).getAvailableModels()
      const { content } = await provider(name).complete(
        [{ role: 'user', content: question }],
        { model: models[0] }
      )
      return {
        supported: content.includes(question),
        models,
        defaultModel: models[0],
      }
    },
    /** Sends the request to both kinds of API */
    async validateRequestStructure(request: object) {
      const { messages } = request as { messages?: { content: string }[] }
      const question = `${messages?.[0]?.content ?? ''} ${newQuestion()}`
      for (const name of ['openai', 'anthropic']) {
        await provider(name)
          .complete([{ role: 'user', content: question }], {
            model: 'harness-model',
          })
          .catch(() => {})
      }
      const requests = await requestsWith(question)
      return {
        valid: requests.length === 2 && requests.every(r => !r.problems.length),
        errors: requests.flatMap(r => r.problems),
      }
    },
    async validateMessages(messages: object[]) {
      const question = newQuestion()
      const { content } = await provider('openai').complete(
        [
          ...(messages as ModelRequest['body']['messages']).map(m => ({
            ...m,
            role: m.role as 'system' | 'user' | 'assistant',
          })),
          { role: 'user', content: question },
        ],
        { model: 'harness-model' }
      )
      const [request] = await requestsWith(question)
      return {
        valid: content.includes(question) && !request.problems.length,
        supportedRoles: [...new Set(request.body.messages.map(m => m.role))],
      }
    },
    async getStreamingSupport() {
      const chunks: string[] = []
      const question = `Say this in pieces: ${newQuestion()}`
      const { content } = await provider('openai').completeStream(
        [{ role: 'user', content: question }],
        { model: 'harness-model' },
        ({ content }) => content && chunks.push(content)
      )
      return {
        supported:
          chunks.length > 1 &&
          chunks.join('') === content &&
          content.includes(question),
        chunkSize: mean(chunks.map(({ length }) => length)),
      }
    },
    async getErrorHandlingConfig() {
      const question = newQuestion()
      const answer = await service({
        apiKey: `busy-${MODEL_RETRIES}-${question}`,
      }).generateResponse(question)
      return {
        retryEnabled: answer.includes(question),
        maxRetries: MODEL_RETRIES,
        backoffStrategy: 'exponential',
      }
    },
    // One limit for all of it
    getTimeoutConfig: async () => ({
      connectionTimeoutMs: MODEL_TIMEOUT_MS,
      readTimeoutMs: MODEL_TIMEOUT_MS,
      totalTimeoutMs: MODEL_TIMEOUT_MS,
    }),
    async getErrorMessageFormats() {
      const messageOf = (config: { apiKey: string; apiEndpoint?: string }) =>
        service(config).generateResponse('Hello')
      return {
        authError: await messageOf({ apiKey: 'wrong-key' }),
        rateLimitError: await messageOf({ apiKey: 'busy-key' }),
        networkError: await messageOf({
          apiKey: 'harness',
          apiEndpoint: 'http://127.0.0.1:1/',
        }),
      }
    },
    async getCognitiveIntegration() {
      const conversation = Date.now()
      const secret = newQuestion()
      const first = await promptFor(secret, conversation)
      const second = await promptFor(newQuestion(), conversation)
      const other = await promptFor(newQuestion(), conversation + 1)
      return {
        connected: first.includes(secret),
        contextAware: second.includes(secret),
        memoryEnabled: second.includes(secret) && !other.includes(secret),
      }
    },
    async getContextBuildingConfig() {
      const conversation = Date.now()
      const earlier = newQuestion()
      await promptFor(earlier, conversation)
      const prompt = await promptFor(newQuestion(), conversation)
      return {
        memoryIntegration: prompt.includes(earlier),
        // How much it was this time, as there is no setting for it
        maxContextTokens: Math.ceil(prompt.length / 4),
      }
    },
    async getPersonalityConfig() {
      const { personality } = await ipc<{ personality: string }>('persona_get')
      const prompt = await promptFor(newQuestion(), Date.now())
      return {
        personalityEnabled: personality.length > 0,
        // Quotes and line breaks are escaped in the request
        systemPromptInjection: prompt.includes(
          JSON.stringify(personality).slice(1, -1)
        ),
        toneAdaptation: prompt.includes('Current emotional state'),
      }
    },
    async getLatencyMetrics() {
      const times: number[] = []
      for (let i = 0; i < 20; i++) {
        const start = performance.now()
        await llm.generateResponse('Hello')
        times.push(performance.now() - start)
      }
      times.sort((a, b) => a - b)
      return {
        averageLatencyMs: mean(times),
        p95LatencyMs: times[18],
        p99LatencyMs: times[19],
      }
    },
    async getUsageStatistics() {
      await llm.generateResponse('Hello')
      const { usage } = llm
        .getAllFunctions()
        .find(({ id }) => id === CognitiveFunctionType.GENERAL)!
      return {
        totalTokensUsed: usage.totalTokens,
        totalRequests: usage.requestCount,
        averageTokensPerRequest: usage.totalTokens / usage.requestCount,
      }
    },
  }
}

// ── The orchestrator ─────────────────────────────────────────────────────────

export const orchestratorHooks = {
  getConnectionStatus: () =>
    backend<{ connected: boolean; latency: number }>('getConnectionStatus'),
  getSchedulerStatus: () =>
    backend<{ active: boolean; pendingTasks: number }>('getSchedulerStatus'),
  scheduleTask: (name: string, cron: string) =>
    // The scheduler counts seconds too
    backend<{ scheduled: boolean; taskId: string }>(
      'scheduleTask',
      name,
      cron.split(' ').length === 5 ? `0 ${cron}` : cron
    ),
  listTasks: () =>
    backend<Array<{ id: string; name: string; cron: string }>>('listTasks'),
  cancelTask: (taskId: string) =>
    backend<{ cancelled: boolean }>('cancelTask', taskId),
  dispatchWebhook: (event: string, payload: unknown) =>
    backend<{ received: boolean; handled: boolean }>(
      'dispatchWebhook',
      event,
      payload
    ),
  sendMessage: (chatId: number, text: string) =>
    backend<{ sent: boolean; messageId: number }>('sendMessage', chatId, text),
  async getAccountInfo() {
    const { configured, email, displayName } = await backend<{
      configured: boolean
      email: string
      displayName: string
    }>('getAccountInfo')
    return { configured, address: email, displayName }
  },
}

// ── IPC ──────────────────────────────────────────────────────────────────────

const receivesEvents = async (channel: string) => {
  const sent = newQuestion()
  const event = await backend<{ eventType: string; data: unknown }>(
    'ipcEvent',
    channel,
    sent
  )
  return event.eventType === channel && event.data === sent
}

export const ipcHooks = {
  isConnected: async () =>
    (await orchestratorHooks.getConnectionStatus()).connected,
  async send(channel: string, data: unknown) {
    const received = await ipc(channel, { data })
    return {
      success: JSON.stringify(received) === JSON.stringify(data),
      messageId: newQuestion(),
    }
  },
  canReceive: receivesEvents,
  async invoke(channel: string, data: unknown) {
    return { success: true, response: await ipc(channel, { data }) }
  },
  async measureLatency() {
    const times = await backend<number[]>('ipcLatency', 50)
    return {
      averageMs: mean(times),
      minMs: Math.min(...times),
      maxMs: Math.max(...times),
    }
  },
  async measureThroughput(count: number) {
    const totalTime = await backend<number>('ipcThroughput', count)
    return { messagesPerSecond: (count / totalTime) * 1000, totalTime }
  },
  async testLargePayload(sizeKb: number) {
    const data = 'ü'.repeat((sizeKb * 1024) / 2)
    const start = performance.now()
    const received = await ipc('test-channel', { data })
    return {
      success: received === data,
      transferTime: performance.now() - start,
    }
  },
  /** Nothing answers on a channel that nobody has registered */
  async checkPermissions(channel: string) {
    try {
      await ipc(channel)
      return { allowed: true, reason: 'registered' }
    } catch (error) {
      return { allowed: false, reason: (error as Error).message }
    }
  },
}

export const ipcStorageHooks = {
  set: async (key: string, value: unknown) =>
    (await ipc<{ success: boolean }>('request_storage_set', { key, value }))
      .success,
  get: async (key: string) =>
    (await ipc<{ value?: unknown }>('request_storage_get', { key })).value ??
    null,
  delete: async (key: string) =>
    (await ipc<{ success: boolean }>('request_storage_delete', { key }))
      .success,
  keys: async () =>
    (await ipc<{ keys: string[] }>('request_storage_keys')).keys,
}

export const cognitiveBridgeHooks = {
  isConnected: ipcHooks.isConnected,
  async sendCommand(_command: string, { input }: { input: string }) {
    const result = await ipc<{ response: string }>('cognitive_quick_process', {
      message: input,
      chatId: 'harness',
    })
    return { success: result.response.includes(input), result }
  },
  canReceiveEvents: () => receivesEvents('cognitive_state'),
}

// ── The computer ─────────────────────────────────────────────────────────────

const hasModule = async (name: string) =>
  (await backend<string[]>('nativeModules')).includes(name)

export const nativeModulesHooks = {
  getAvailable: () => backend<string[]>('nativeModules'),
  sqlite: { isAvailable: () => hasModule('sqlite') },
  crypto: { isAvailable: () => hasModule('crypto') },
}

export const systemHooks = {
  getInfo: () =>
    backend<{ platform: string; arch: string; version: string }>('systemInfo'),
  fs: { isAvailable: () => hasModule('fs') },
}
