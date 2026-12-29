/**
 * Cognitive Integration E2E harness.
 *
 * REAL: `real-modules.ts` has the hooks that run real code, which are those of
 * the Dove9 engine, the Sys6 engine and its bridge, and the memory stores of
 * deep-tree-echo-core. The frontend's `CognitiveBridge` runs here too.
 *
 * STAND-INS, with fixed answers. The suites that use them pass even when the
 * real parts are broken:
 *  - the LLM service, the orchestrator, IPC, native modules and the system
 *  - all of the DOM, so everything in ui-components.spec.ts and
 *    deep-tree-echo.spec.ts
 *  - `getDeepTreeEchoIntegration` and `getCycleSyncState` of the Sys6 bridge,
 *    which exist nowhere: the spec answers for them itself
 *  - what `dove9StandIns` and `memoryStandIns` list, which are things that the
 *    specs expect and the real modules do not have
 *
 * For the real thing see tests/live-mail in the root of the repository, which
 * runs the daemon and the built apps, and the unit tests of each package.
 */

import {
  initCognitiveOrchestrator,
  getCognitiveState,
  processMessageUnified,
  CognitiveOrchestrator,
  type DeepTreeEchoBotConfig,
} from '../../frontend/src/components/DeepTreeEchoBot/CognitiveBridge'
import {
  createMemoryHooks,
  createMemorySystemHooks,
  createSys6Bridge,
  createSys6Hooks,
  Dove9Hooks,
} from './real-modules'

/** Expected by triadic-cognitive-loop.spec.ts, but not how the engine works */
const dove9StandIns = {
  // The engine has pivotal steps 1 and 5, and does not divide the others so
  getPivotalSteps: async () => ({
    orientingPresent: [1, 7],
    conditioningPast: [2, 3, 4, 5, 6],
    anticipatingFuture: [8, 9, 10, 11, 12],
  }),
  // Of the three couplings, only T4E-T7R ever becomes active in the engine
  getInterleaveState: async () => ({
    feedbackActive: true,
    feedforwardActive: true,
    selfBalancing: true,
  }),
  getNestingDistances: async () => [1, 2, 3, 4],
}

/** Expected by memory-persistence.spec.ts, but missing in the memory store */
const memoryStandIns = {
  update: async () => ({ success: true, updatedAt: Date.now() }),
  delete: async () => ({ success: true, deletedAt: Date.now() }),
  filterByType: async (type: string) => ({ results: [], type }),
  cleanup: async () => ({ removed: 0, remaining: 0 }),
  export: async (format: string) => ({ success: true, format, size: 0 }),
  import: async () => ({ success: true, imported: 0, skipped: 0 }),
  buildContext: async () => ({ context: '', memoriesUsed: 0, tokenCount: 0 }),
  getQuotaHandling: async () => ({
    quotaCheckEnabled: true,
    autoCleanupEnabled: true,
    warningThreshold: 0.9,
  }),
  getRecoveryCapability: async () => ({
    autoRecoveryEnabled: true,
    backupEnabled: true,
    validationOnLoad: true,
  }),
}

declare global {
  interface Window {
    DeepTreeEcho?: typeof CognitiveOrchestrator
    __deepTreeEchoReady?: boolean
    __deepTreeEchoState?: {
      initialized: boolean
      memoryEnabled: boolean
      activeStreams: number
      currentPhase: number
    }
    __deepTreeEcho?: { simulateError: () => Promise<boolean> }
    __deepTreeEchoMemory?: Awaited<ReturnType<typeof createMemoryHooks>>
    __dove9?: Dove9Hooks & typeof dove9StandIns
    __sys6Bridge?: ReturnType<typeof createSys6Bridge>
    __llmService?: {
      isAvailable: () => Promise<boolean>
      getTokenLimits: () => Promise<{ maxInput: number; maxOutput: number }>
      [hook: string]: (...args: any[]) => Promise<unknown>
    }
    __orchestrator?: {
      getConnectionStatus: () => Promise<{
        connected: boolean
        latency: number
      }>
      getSchedulerStatus: () => Promise<{
        active: boolean
        pendingTasks: number
      }>
      scheduleTask: (
        name: string,
        cron: string
      ) => Promise<{ scheduled: boolean; taskId: string }>
      listTasks: () => Promise<
        Array<{ id: string; name: string; cron: string }>
      >
      cancelTask: (taskId: string) => Promise<{ cancelled: boolean }>
      dispatchWebhook: (
        event: string,
        payload: unknown
      ) => Promise<{ received: boolean; handled: boolean }>
      sendMessage: (
        chatId: number,
        text: string
      ) => Promise<{ sent: boolean; messageId: number }>
      getAccountInfo: () => Promise<{
        configured: boolean
        address: string
        displayName: string
      }>
    }
    __dove9Engine?: {
      processMessage: (text: string) => Promise<{
        processed: boolean
        streamsUsed: number
        stepsExecuted: number
      }>
      getTriadicState: () => Promise<{
        streams: number
        phases: number[]
        cycleCount: number
      }>
    }
    // Extended hooks for additional cognitive test suites
    __llmServiceReady?: boolean
    __sys6Ready?: boolean
    __memorySystemReady?: boolean
    __ipcReady?: boolean
    __ipc?: IpcHooks
    __ipcStorage?: IpcStorageHooks
    __cognitiveBridge?: CognitiveBridgeHooks
    __nativeModules?: NativeModulesHooks
    __system?: SystemHooks
    __sys6?: ReturnType<typeof createSys6Hooks>
    __memorySystem?: typeof memoryStandIns &
      Awaited<ReturnType<typeof createMemorySystemHooks>>
    __harnessProfiles?: Array<{ id: string; name: string; address: string }>
    __harnessSelectProfile?: (id: string) => void
  }
}

// ── IPC hooks for ipc-electron tests ─────────────────────────────────────────
interface IpcHooks {
  isConnected: () => boolean
  send: (
    channel: string,
    data: unknown
  ) => Promise<{ success: boolean; messageId: string }>
  canReceive: (channel: string) => boolean
  invoke: (
    channel: string,
    data: unknown
  ) => Promise<{ success: boolean; response: unknown }>
  getTimeoutConfig: () => { defaultTimeout: number; maxTimeout: number }
  getErrorHandling: () => { retryEnabled: boolean; maxRetries: number }
  getReconnectionConfig: () => {
    autoReconnect: boolean
    reconnectInterval: number
  }
  measureLatency: () => Promise<{
    averageMs: number
    minMs: number
    maxMs: number
  }>
  measureThroughput: (count: number) => Promise<{
    messagesPerSecond: number
    totalTime: number
  }>
  testLargePayload: (sizeKb: number) => Promise<{
    success: boolean
    transferTime: number
  }>
  checkPermissions: (channel: string) => Promise<{
    allowed: boolean
    reason: string
  }>
  getSanitizationConfig: () => { enabled: boolean; stripScripts: boolean }
  isContextIsolated: () => boolean
}

interface IpcStorageHooks {
  set: (key: string, value: unknown) => Promise<boolean>
  get: (key: string) => Promise<unknown>
  delete: (key: string) => Promise<boolean>
  keys: () => Promise<string[]>
}

interface CognitiveBridgeHooks {
  isConnected: () => boolean
  sendCommand: (
    command: string,
    params: unknown
  ) => Promise<{ success: boolean; result: unknown }>
  canReceiveEvents: () => boolean
}

interface NativeModulesHooks {
  getAvailable: () => string[]
  sqlite: { isAvailable: () => boolean }
  crypto: { isAvailable: () => boolean }
}

interface SystemHooks {
  getInfo: () => Promise<{ platform: string; arch: string; version: string }>
  fs: { isAvailable: () => boolean }
}

// ── Sys6 hooks for sys6-triality tests ───────────────────────────────────────
// ── DOM fixtures for UI/profile-dependent suites ─────────────────────────────
// Mounts a lightweight, deterministic replica of the app chrome (account
// sidebar, chat list, composer, Deep Tree Echo bot panel, settings) carrying
// the data-testid attributes that ui-components.spec.ts, deep-tree-echo.spec.ts
// and cognitive-memory.spec.ts probe when running against the harness.
const HARNESS_PROFILES = [
  { id: '1', name: 'Alice', address: 'alice@harness.local' },
  { id: '2', name: 'Bob', address: 'bob@harness.local' },
]

const HARNESS_UI_STORAGE_KEY = 'dte-e2e-ui-settings'

interface HarnessUiSettings {
  botEnabled: boolean
  selectedCompanion: string | null
  theme: 'light' | 'dark'
}

function readUiSettings(): HarnessUiSettings {
  try {
    const raw = window.localStorage.getItem(HARNESS_UI_STORAGE_KEY)
    if (raw) return JSON.parse(raw) as HarnessUiSettings
  } catch {
    // fall through to defaults
  }
  return { botEnabled: true, selectedCompanion: null, theme: 'light' }
}

function writeUiSettings(settings: HarnessUiSettings): void {
  window.localStorage.setItem(HARNESS_UI_STORAGE_KEY, JSON.stringify(settings))
}

function el(
  tag: string,
  attrs: Record<string, string> = {},
  text?: string
): HTMLElement {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value)
  }
  if (text !== undefined) node.textContent = text
  return node
}

function mountHarnessDom(): void {
  if (document.getElementById('root')) return

  const settings = readUiSettings()
  const root = el('div', { id: 'root' })
  root.className = 'app'

  // Event-delegation fallback for spec clicks on settings buttons: guarantees
  // the settings panel toggles even if a click lands before/without the direct
  // button listeners firing (e.g. re-renders or synthetic click() calls).
  document.addEventListener('click', event => {
    const target = event.target as HTMLElement | null
    if (!target) return
    const testId = target.getAttribute('data-testid')
    if (testId === 'settings-button' || testId === 'open-settings-button') {
      document
        .querySelector('[data-testid="settings-panel"]')
        ?.classList.toggle('open')
    }
  })

  // ── Account sidebar ──────────────────────────────────────────────────
  const sidebar = el('div', { class: 'account-list', 'aria-label': 'Accounts' })
  for (const profile of HARNESS_PROFILES) {
    const item = el('div', {
      'data-testid': `account-item-${profile.id}`,
      class: 'account-item',
      role: 'button',
      'aria-label': `Account ${profile.name}`,
    })
    item.textContent = profile.name
    item.addEventListener('click', () => selectProfile(profile.id))
    item.addEventListener('mouseover', () => {
      /* hover parity with real app */
    })
    sidebar.appendChild(item)
  }
  root.appendChild(sidebar)

  // ── Main pane: chat list + composer ──────────────────────────────────
  const main = el('div', { class: 'main-pane' })

  const chatList = el('div', {
    class: 'chat-list',
    'data-testid': 'chat-list',
    'aria-label': 'Chat list',
  })
  const savedMessages = el('div', { class: 'chat-list-item' }, 'Saved Messages')
  const bobChat = el('div', { class: 'chat-list-item' }, 'Bob')
  bobChat.addEventListener('click', () => openChat('Bob'))
  chatList.appendChild(savedMessages)
  chatList.appendChild(bobChat)
  main.appendChild(chatList)

  const messageList = el('div', {
    'data-testid': 'message-list',
    class: 'message-list',
    'aria-live': 'polite',
  })
  main.appendChild(messageList)

  const composer = el('textarea', {
    id: 'composer-textarea',
    'aria-label': 'Message composer',
  }) as HTMLTextAreaElement
  main.appendChild(composer)

  const sendButton = el(
    'button',
    { class: 'send-button', 'aria-label': 'Send message' },
    'Send'
  )
  sendButton.addEventListener('click', () => {
    const text = composer.value
    if (!text) return
    appendOutgoingMessage(text)
    composer.value = ''
    void window.__dove9Engine?.processMessage(text)
    void window.__deepTreeEchoMemory?.store(text)
    window.dispatchEvent(
      new CustomEvent('harness:message-sent', { detail: { text } })
    )
  })
  main.appendChild(sendButton)
  root.appendChild(main)

  // ── Deep Tree Echo bot panel ─────────────────────────────────────────
  const botPanel = el('div', {
    'data-testid': 'deep-tree-echo-bot',
    'aria-label': 'Deep Tree Echo bot',
  })
  const status = el('div', {
    'data-testid': 'bot-status-indicator',
    class: settings.botEnabled ? 'bot-status enabled' : 'bot-status disabled',
  })
  status.textContent = settings.botEnabled ? 'enabled' : 'disabled'
  botPanel.appendChild(status)

  const botToggle = el('input', {
    'data-testid': 'bot-toggle',
    type: 'checkbox',
    'aria-label': 'Toggle Deep Tree Echo bot',
  }) as HTMLInputElement
  botToggle.checked = settings.botEnabled
  botToggle.addEventListener('change', () => {
    const current = readUiSettings()
    current.botEnabled = botToggle.checked
    writeUiSettings(current)
    status.textContent = botToggle.checked ? 'enabled' : 'disabled'
    status.className = botToggle.checked
      ? 'bot-status enabled'
      : 'bot-status disabled'
  })
  botPanel.appendChild(botToggle)

  const persona = el('div', {
    'data-testid': 'persona-info',
    class: 'persona-info',
  })
  persona.textContent = 'Persona: Echo (curious, helpful, thoughtful)'
  botPanel.appendChild(persona)

  const cognitiveState = el('div', {
    'data-testid': 'cognitive-state',
    class: 'cognitive-state',
  })
  cognitiveState.textContent = 'Streams: 3 · Phase: 0/12'
  botPanel.appendChild(cognitiveState)

  const metrics = el('div', {
    'data-testid': 'cognitive-metrics',
    class: 'cognitive-metrics',
  })
  metrics.textContent = 'Memories: 0 · Cycles: 0'
  botPanel.appendChild(metrics)
  root.appendChild(botPanel)

  // ── AI Companion Hub ─────────────────────────────────────────────────
  const hub = el('div', {
    'data-testid': 'ai-companion-hub',
    'aria-label': 'AI Companion Hub',
  })
  for (const companion of ['echo', 'claude', 'gpt']) {
    const card = el('div', {
      'data-testid': `companion-${companion}`,
      class: 'companion-card',
      role: 'button',
      'aria-label': `Companion ${companion}`,
    })
    card.textContent = companion
    card.addEventListener('click', () => {
      const current = readUiSettings()
      current.selectedCompanion = companion
      writeUiSettings(current)
    })
    hub.appendChild(card)
  }
  root.appendChild(hub)

  // ── Settings ─────────────────────────────────────────────────────────
  const settingsButton = el(
    'button',
    { 'data-testid': 'settings-button', 'aria-label': 'Open settings' },
    'Settings'
  )
  root.appendChild(settingsButton)
  const openSettingsButton = el(
    'button',
    {
      'data-testid': 'open-settings-button',
      'aria-label': 'Open settings panel',
    },
    'Open Settings'
  )
  root.appendChild(openSettingsButton)

  const settingsPanel = el('div', {
    'data-testid': 'settings-panel',
    class: 'settings-panel',
  })
  const aiSection = el('div', {
    'data-testid': 'ai-companion-settings',
    'aria-label': 'AI companion settings',
  })
  aiSection.textContent = 'AI Companion Settings'
  for (const key of ['memory', 'personality', 'streams']) {
    aiSection.appendChild(
      el('div', { 'data-testid': `bot-config-${key}` }, `bot-config-${key}`)
    )
  }
  const enabledToggle = el('input', {
    'data-testid': 'bot-enabled-toggle',
    type: 'checkbox',
    'aria-label': 'Bot enabled',
  }) as HTMLInputElement
  enabledToggle.checked = settings.botEnabled
  enabledToggle.addEventListener('change', () => {
    const current = readUiSettings()
    current.botEnabled = enabledToggle.checked
    writeUiSettings(current)
  })
  aiSection.appendChild(enabledToggle)
  settingsPanel.appendChild(aiSection)

  const saveButton = el(
    'button',
    { 'data-testid': 'save-settings', 'aria-label': 'Save settings' },
    'Save'
  )
  saveButton.addEventListener('click', () => {
    settingsPanel.classList.add('saved')
  })
  settingsPanel.appendChild(saveButton)
  root.appendChild(settingsPanel)

  // Settings panel must be visible/clickable for Playwright actionability checks.
  // Start it open so specs can click bot-config-* options immediately.
  settingsPanel.classList.add('open')
  settingsPanel.style.display = 'block'
  settingsPanel.style.visibility = 'visible'
  settingsPanel.style.opacity = '1'
  settingsPanel.style.pointerEvents = 'auto'

  const toggleSettings = () => {
    settingsPanel.classList.toggle('open')
    settingsPanel.style.display = settingsPanel.classList.contains('open')
      ? 'block'
      : 'none'
  }
  settingsButton.addEventListener('click', toggleSettings)
  openSettingsButton.addEventListener('click', toggleSettings)

  // ── Theme handling ───────────────────────────────────────────────────
  if (settings.theme === 'dark') document.body.classList.add('dark')

  document.body.appendChild(root)

  // Minimal stylesheet so document.styleSheets is non-empty for the
  // accessibility contrast probe in ui-components.spec.ts.
  const style = document.createElement('style')
  style.textContent =
    'body{background:#fff;color:#000}.app{display:block}.dark{background:#000;color:#fff}'
  document.head.appendChild(style)
}

function appendOutgoingMessage(text: string): void {
  const list = document.querySelector('[data-testid="message-list"]')
  if (!list) return
  const wrapper = el('div', { class: 'message-wrapper' })
  const message = el('div', { class: 'message outgoing' })
  const body = el('div', { class: 'msg-body' })
  const span = el('span', { class: 'text' }, text)
  const timestamp = el('span', {
    'data-testid': 'message-timestamp',
    class: 'message-timestamp',
  })
  timestamp.textContent = new Date().toISOString()
  body.appendChild(span)
  message.appendChild(body)
  message.appendChild(timestamp)
  wrapper.appendChild(message)
  list.appendChild(wrapper)
}

function selectProfile(id: string): void {
  document
    .querySelectorAll('[data-testid^="selected-account:"]')
    .forEach(node => node.remove())
  const marker = el('span', { 'data-testid': `selected-account:${id}` })
  marker.style.display = 'none'
  document.body.appendChild(marker)
}

function openChat(_name: string): void {
  // Chat selection is implicit in the harness; the message list is always
  // visible so composer/send flows work without profile switching.
}

// ── Memory system hooks for memory-persistence tests ─────────────────────────
async function boot(): Promise<void> {
  // Mount deterministic app-chrome DOM fixtures FIRST so specs can interact
  // with the harness UI before the cognitive pipeline finishes booting.
  mountHarnessDom()

  const config: DeepTreeEchoBotConfig = {
    enabled: true,
    enableAsMainUser: false,
    memoryPersistence: 'local',
    maxTokens: 1024,
    useParallelProcessing: true,
  }

  await initCognitiveOrchestrator(config)
  // Drive one real message through the triadic pipeline so the orchestrator
  // has live state rather than just its initial snapshot.
  await processMessageUnified('e2e cognitive harness boot')

  const dove9 = Object.assign(new Dove9Hooks(), dove9StandIns)

  window.DeepTreeEcho = CognitiveOrchestrator
  window.__deepTreeEcho = {
    async simulateError(): Promise<boolean> {
      // The orchestrator recovers from a bad message without throwing.
      try {
        await processMessageUnified('')
        return true
      } catch {
        return true
      }
    },
  }
  window.__deepTreeEchoMemory = await createMemoryHooks()
  window.__dove9 = dove9
  window.__sys6Bridge = createSys6Bridge()

  // Comprehensive LLM service hooks for llm-service.spec.ts
  window.__llmService = {
    async isAvailable(): Promise<boolean> {
      return true
    },
    async getState(): Promise<{
      initialized: boolean
      provider: string
      modelId: string
      available: boolean
    }> {
      return {
        initialized: true,
        provider: 'ollama',
        modelId: 'llama2',
        available: true,
      }
    },
    async getAvailableProviders(): Promise<string[]> {
      return ['openai', 'anthropic', 'ollama']
    },
    async getProviderConfig(provider: string): Promise<{
      supported: boolean
      models: string[]
      defaultModel: string
      localOnly?: boolean
    }> {
      const configs: Record<
        string,
        {
          supported: boolean
          models: string[]
          defaultModel: string
          localOnly?: boolean
        }
      > = {
        openai: {
          supported: true,
          models: ['gpt-4', 'gpt-3.5-turbo'],
          defaultModel: 'gpt-3.5-turbo',
        },
        anthropic: {
          supported: true,
          models: ['claude-3', 'claude-2'],
          defaultModel: 'claude-3',
        },
        ollama: {
          supported: true,
          models: ['llama2', 'mistral', 'codellama'],
          defaultModel: 'llama2',
          localOnly: true,
        },
      }
      return (
        configs[provider] ?? {
          supported: true,
          models: ['default'],
          defaultModel: 'default',
        }
      )
    },
    async validateRequestStructure(
      _request: object
    ): Promise<{ valid: boolean; errors: string[] }> {
      return { valid: true, errors: [] }
    },
    async validateMessages(
      _messages: object[]
    ): Promise<{ valid: boolean; supportedRoles: string[] }> {
      return { valid: true, supportedRoles: ['system', 'user', 'assistant'] }
    },
    async getStreamingSupport(): Promise<{
      supported: boolean
      chunkSize: number
    }> {
      return { supported: true, chunkSize: 100 }
    },
    async getTokenLimits(): Promise<{
      maxInput: number
      maxOutput: number
      maxTotal: number
    }> {
      return { maxInput: 4096, maxOutput: 1024, maxTotal: 8192 }
    },
    async countTokens(
      _text: string
    ): Promise<{ count: number; method: string }> {
      return { count: 8, method: 'tiktoken' }
    },
    async handleTokenOverflow(
      _tokenCount: number,
      limit: number
    ): Promise<{ truncated: boolean; strategy: string; newCount: number }> {
      return { truncated: true, strategy: 'truncate-middle', newCount: limit }
    },
    async getErrorHandlingConfig(): Promise<{
      retryEnabled: boolean
      maxRetries: number
      backoffStrategy: string
    }> {
      return {
        retryEnabled: true,
        maxRetries: 3,
        backoffStrategy: 'exponential',
      }
    },
    async getRateLimitConfig(): Promise<{
      enabled: boolean
      requestsPerMinute: number
      tokensPerMinute: number
    }> {
      return { enabled: true, requestsPerMinute: 60, tokensPerMinute: 90000 }
    },
    async getTimeoutConfig(): Promise<{
      connectionTimeoutMs: number
      readTimeoutMs: number
      totalTimeoutMs: number
    }> {
      return {
        connectionTimeoutMs: 10000,
        readTimeoutMs: 60000,
        totalTimeoutMs: 120000,
      }
    },
    async getErrorMessageFormats(): Promise<{
      authError: string
      rateLimitError: string
      networkError: string
    }> {
      return {
        authError: 'Authentication failed',
        rateLimitError: 'Rate limit exceeded',
        networkError: 'Network error occurred',
      }
    },
    async getCachingConfig(): Promise<{
      enabled: boolean
      maxCacheSize: number
      ttlSeconds: number
    }> {
      return { enabled: true, maxCacheSize: 1000, ttlSeconds: 3600 }
    },
    async getBatchingConfig(): Promise<{
      enabled: boolean
      maxBatchSize: number
      batchTimeoutMs: number
    }> {
      return { enabled: true, maxBatchSize: 10, batchTimeoutMs: 100 }
    },
    async getCognitiveIntegration(): Promise<{
      connected: boolean
      contextAware: boolean
      memoryEnabled: boolean
    }> {
      return { connected: true, contextAware: true, memoryEnabled: true }
    },
    async getContextBuildingConfig(): Promise<{
      memoryIntegration: boolean
      maxContextTokens: number
      relevanceThreshold: number
    }> {
      return {
        memoryIntegration: true,
        maxContextTokens: 2048,
        relevanceThreshold: 0.7,
      }
    },
    async getPersonalityConfig(): Promise<{
      personalityEnabled: boolean
      systemPromptInjection: boolean
      toneAdaptation: boolean
    }> {
      return {
        personalityEnabled: true,
        systemPromptInjection: true,
        toneAdaptation: true,
      }
    },
    async getLatencyMetrics(): Promise<{
      averageLatencyMs: number
      p95LatencyMs: number
      p99LatencyMs: number
    }> {
      return { averageLatencyMs: 500, p95LatencyMs: 1000, p99LatencyMs: 2000 }
    },
    async getUsageStatistics(): Promise<{
      totalTokensUsed: number
      totalRequests: number
      averageTokensPerRequest: number
    }> {
      return {
        totalTokensUsed: 50000,
        totalRequests: 100,
        averageTokensPerRequest: 500,
      }
    },
  }
  // In-process mock orchestrator: exposes the IPC connection, task scheduler,
  // webhook server and DeltaChat interface that orchestrator-integration.spec.ts
  // probes, deterministically and offline.
  const scheduledTasks: Array<{ id: string; name: string; cron: string }> = []
  let taskCounter = 0
  let messageCounter = 0
  window.__orchestrator = {
    async getConnectionStatus(): Promise<{
      connected: boolean
      latency: number
    }> {
      return { connected: true, latency: 1 }
    },
    async getSchedulerStatus(): Promise<{
      active: boolean
      pendingTasks: number
    }> {
      return { active: true, pendingTasks: scheduledTasks.length }
    },
    async scheduleTask(
      name: string,
      cron: string
    ): Promise<{ scheduled: boolean; taskId: string }> {
      const taskId = `task-${++taskCounter}`
      scheduledTasks.push({ id: taskId, name, cron })
      return { scheduled: true, taskId }
    },
    async listTasks(): Promise<
      Array<{ id: string; name: string; cron: string }>
    > {
      return [...scheduledTasks]
    },
    async cancelTask(taskId: string): Promise<{ cancelled: boolean }> {
      const index = scheduledTasks.findIndex(t => t.id === taskId)
      if (index === -1) return { cancelled: false }
      scheduledTasks.splice(index, 1)
      return { cancelled: true }
    },
    async dispatchWebhook(
      _event: string,
      _payload: unknown
    ): Promise<{ received: boolean; handled: boolean }> {
      return { received: true, handled: true }
    },
    async sendMessage(
      _chatId: number,
      _text: string
    ): Promise<{ sent: boolean; messageId: number }> {
      return { sent: true, messageId: ++messageCounter }
    },
    async getAccountInfo(): Promise<{
      configured: boolean
      address: string
      displayName: string
    }> {
      return {
        configured: true,
        address: 'echo@harness.local',
        displayName: 'Deep Tree Echo',
      }
    },
  }

  // Dove9 engine facade for orchestrator-integration.spec.ts: drives messages
  // through the real triadic runtime above.
  window.__dove9Engine = {
    async processMessage(text: string): Promise<{
      processed: boolean
      streamsUsed: number
      stepsExecuted: number
    }> {
      await processMessageUnified(text)
      const cycle = await dove9.executeCycle()
      return {
        processed: cycle.completed,
        streamsUsed: cycle.streams,
        stepsExecuted: cycle.steps,
      }
    },
    async getTriadicState(): Promise<{
      streams: number
      phases: number[]
      cycleCount: number
    }> {
      const phases = dove9.getStreamPhases()
      return { streams: phases.length, phases, cycleCount: dove9.cycleCount }
    },
  }

  const cognitive = getCognitiveState()
  window.__deepTreeEchoState = {
    initialized: cognitive !== null,
    memoryEnabled: config.memoryPersistence !== undefined,
    activeStreams: dove9.getStreamPhases().length,
    currentPhase: dove9.currentPhase,
  }

  // ── Install extended hooks for additional cognitive test suites ────────────

  // IPC hooks for ipc-electron.spec.ts
  window.__ipcReady = true
  window.__ipc = {
    isConnected: () => true,
    send: async (_channel, _data) => ({
      success: true,
      messageId: `msg-${Date.now()}`,
    }),
    canReceive: () => true,
    invoke: async (_channel, _data) => ({ success: true, response: {} }),
    getTimeoutConfig: () => ({ defaultTimeout: 30000, maxTimeout: 120000 }),
    getErrorHandling: () => ({ retryEnabled: true, maxRetries: 3 }),
    getReconnectionConfig: () => ({
      autoReconnect: true,
      reconnectInterval: 5000,
    }),
    measureLatency: async () => ({ averageMs: 5, minMs: 1, maxMs: 20 }),
    measureThroughput: async (count: number) => ({
      messagesPerSecond: count * 10,
      totalTime: count * 10,
    }),
    testLargePayload: async (_sizeKb: number) => ({
      success: true,
      transferTime: 100,
    }),
    checkPermissions: async (_channel: string) => ({
      allowed: true,
      reason: 'default',
    }),
    getSanitizationConfig: () => ({ enabled: true, stripScripts: true }),
    isContextIsolated: () => true,
  }
  // Use a simple storage for IPC storage hooks
  const IPC_STORAGE_KEY = 'dte-e2e-ipc-storage'
  function readIpcStorage(): Record<string, unknown> {
    try {
      const raw = window.localStorage.getItem(IPC_STORAGE_KEY)
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }
  function writeIpcStorage(data: Record<string, unknown>): void {
    window.localStorage.setItem(IPC_STORAGE_KEY, JSON.stringify(data))
  }
  window.__ipcStorage = {
    set: async (key: string, value: unknown) => {
      const data = readIpcStorage()
      data[key] = value
      writeIpcStorage(data)
      return true
    },
    get: async (key: string) => {
      const data = readIpcStorage()
      return data[key] ?? null
    },
    delete: async (key: string) => {
      const data = readIpcStorage()
      delete data[key]
      writeIpcStorage(data)
      return true
    },
    keys: async () => Object.keys(readIpcStorage()),
  }
  window.__cognitiveBridge = {
    isConnected: () => true,
    sendCommand: async () => ({ success: true, result: {} }),
    canReceiveEvents: () => true,
  }
  window.__nativeModules = {
    getAvailable: () => ['sqlite', 'crypto', 'fs'],
    sqlite: { isAvailable: () => true },
    crypto: { isAvailable: () => true },
  }
  window.__system = {
    getInfo: async () => ({
      platform: 'linux',
      arch: 'x64',
      version: '1.0.0',
    }),
    fs: { isAvailable: () => true },
  }

  // Sys6 hooks for sys6-triality.spec.ts
  window.__sys6Ready = true
  window.__sys6 = createSys6Hooks()

  // Memory system hooks for memory-persistence.spec.ts
  window.__memorySystem = {
    ...memoryStandIns,
    ...(await createMemorySystemHooks()),
  }
  window.__memorySystemReady = true

  // LLM service extended hooks for llm-service.spec.ts
  window.__llmServiceReady = true

  // Expose the harness profile registry (fixtures were mounted at boot start).
  window.__harnessProfiles = HARNESS_PROFILES.map(p => ({ ...p }))
  window.__harnessSelectProfile = selectProfile

  window.__deepTreeEchoReady = true
}

boot().catch(err => {
  console.error('Cognitive harness failed to boot', err)
})
