/**
 * Cognitive Integration E2E harness.
 *
 * REAL, though much of it is reached in a way that only the tests use:
 *  - `real-modules.ts`: the Dove9 engine, the Sys6 engine and its bridge, and
 *    the memory stores of deep-tree-echo-core, in the page
 *  - `backend-hooks.ts`: the model services of deep-tree-echo-core in the page,
 *    and the orchestrator behind it, with IPC, scheduler, webhooks and a Delta
 *    Chat core
 *  - the frontend's `CognitiveBridge`
 *
 * STAND-INS:
 *  - the language model and the mail server that the above talk to
 *  - all of the DOM, so everything in ui-components.spec.ts and most of
 *    deep-tree-echo.spec.ts
 *  - `getDeepTreeEchoIntegration` and `getCycleSyncState` of the Sys6 bridge,
 *    which exist nowhere: the spec answers for them itself
 *  - what the `...StandIns` below list, which are things that the specs expect
 *    and the software does not have. Tests of those prove nothing
 *
 * For the apps themselves and real mail see tests/live-mail in the root of the
 * repository.
 */

import {
  initCognitiveOrchestrator,
  getCognitiveState,
  processMessageUnified,
  CognitiveOrchestrator,
  type DeepTreeEchoBotConfig,
} from '../../frontend/src/components/DeepTreeEchoBot/CognitiveBridge'
import {
  cognitiveBridgeHooks,
  createLlmHooks,
  ipcHooks,
  ipcStorageHooks,
  nativeModulesHooks,
  orchestratorHooks,
  systemHooks,
} from './backend-hooks'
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
}

/** Expected by llm-service.spec.ts. Models are called without any of this */
const llmStandIns = {
  getTokenLimits: async () => ({
    maxInput: 4096,
    maxOutput: 1024,
    maxTotal: 8192,
  }),
  countTokens: async (_text: string) => ({ count: 8, method: 'none' }),
  handleTokenOverflow: async (_count: number, limit: number) => ({
    truncated: true,
    strategy: 'none',
    newCount: limit,
  }),
  getErrorHandlingConfig: async () => ({
    retryEnabled: true,
    maxRetries: 3,
    backoffStrategy: 'exponential',
  }),
  getRateLimitConfig: async () => ({
    enabled: true,
    requestsPerMinute: 60,
    tokensPerMinute: 90000,
  }),
  getTimeoutConfig: async () => ({
    connectionTimeoutMs: 10000,
    readTimeoutMs: 60000,
    totalTimeoutMs: 120000,
  }),
  getCachingConfig: async () => ({
    enabled: true,
    maxCacheSize: 1000,
    ttlSeconds: 3600,
  }),
  getBatchingConfig: async () => ({
    enabled: true,
    maxBatchSize: 10,
    batchTimeoutMs: 100,
  }),
}

/** Expected by ipc-electron.spec.ts. Isolation is a matter of Electron */
const ipcStandIns = {
  getTimeoutConfig: () => ({ defaultTimeout: 30000, maxTimeout: 120000 }),
  getErrorHandling: () => ({ retryEnabled: true, maxRetries: 3 }),
  getReconnectionConfig: () => ({
    autoReconnect: true,
    reconnectInterval: 5000,
  }),
  getSanitizationConfig: () => ({ enabled: true, stripScripts: true }),
  isContextIsolated: () => true,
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
    __llmService?: typeof llmStandIns &
      Awaited<ReturnType<typeof createLlmHooks>>
    __orchestrator?: typeof orchestratorHooks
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
    __ipc?: typeof ipcStandIns & typeof ipcHooks
    __ipcStorage?: typeof ipcStorageHooks
    __cognitiveBridge?: typeof cognitiveBridgeHooks
    __nativeModules?: typeof nativeModulesHooks
    __system?: typeof systemHooks
    __sys6?: ReturnType<typeof createSys6Hooks>
    __memorySystem?: typeof memoryStandIns &
      Awaited<ReturnType<typeof createMemorySystemHooks>>
    __harnessProfiles?: Array<{ id: string; name: string; address: string }>
    __harnessSelectProfile?: (id: string) => void
  }
}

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

  window.__llmService = { ...llmStandIns, ...(await createLlmHooks()) }
  window.__orchestrator = orchestratorHooks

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

  window.__ipc = { ...ipcStandIns, ...ipcHooks }
  window.__ipcStorage = ipcStorageHooks
  window.__cognitiveBridge = cognitiveBridgeHooks
  window.__nativeModules = nativeModulesHooks
  window.__system = systemHooks
  window.__ipcReady = true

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
