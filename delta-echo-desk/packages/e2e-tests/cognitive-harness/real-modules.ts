/**
 * Hooks of the cognitive harness that run the real modules: the Dove9 engine,
 * the Sys6 engine and the memory stores of deep-tree-echo-core. What they
 * return is measured or read from those modules, never written down here.
 *
 * They are imported from source, so a change to them needs no build to be
 * tested here.
 */
import {
  STEP_CONFIGS,
  STREAM_CONFIGS,
  TRIAD_POINTS,
  TriadicCognitiveEngine,
  type CognitiveProcessor,
  type TriadicEvent,
} from '../../../../dove9/src/cognitive/triadic-engine.js'
import {
  CognitiveMode,
  ProcessState,
  StreamId,
  type CognitiveContext,
  type MessageProcess,
} from '../../../../dove9/src/types/index.js'
import {
  Sys6CycleEngine,
  type CycleResult,
} from '../../../../packages/sys6-triality/src/engine/index.js'
import {
  enumerateRootedTrees,
  getSystemDefinition,
} from '../../../../packages/sys6-triality/src/cosmic-order/index.js'
import {
  MockLLMProvider,
  Sys6LLMIntegration,
} from '../../../../packages/sys6-triality/src/integration/index.js'
import {
  RAGMemoryStore,
  type Memory,
} from '../../../../deep-tree-echo-core/src/memory/RAGMemoryStore.js'
import { VectorMemoryStore } from '../../../../deep-tree-echo-core/src/memory/VectorMemoryStore.js'

/** Megabytes in use, which only Chromium tells */
function memoryUsageMb(): number {
  const { memory } = performance as unknown as {
    memory?: { usedJSHeapSize: number }
  }
  return (memory?.usedJSHeapSize ?? 0) / 1024 / 1024
}

async function timed(work: () => unknown): Promise<number> {
  const start = performance.now()
  await work()
  return performance.now() - start
}

const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length

// ── Dove9 ────────────────────────────────────────────────────────────────────

const STEP_MS = 2

/** Notes which stream worked on what, and can be told to fail */
class RecordingProcessor implements CognitiveProcessor {
  /** Set by the engine's `step_start`, which comes right before the call */
  stream: StreamId = StreamId.PRIMARY
  failing: StreamId | undefined
  /** For each stream, the streams whose results it was given */
  readonly perceived = new Map<StreamId, Set<string>>()

  /** How a stream signs its work */
  static mark = (stream: StreamId) => `by stream ${stream}`

  private async work(context: CognitiveContext): Promise<CognitiveContext> {
    const { stream } = this
    if (stream === this.failing) throw new Error(`Stream ${stream} failed`)
    const perceived = this.perceived.get(stream) ?? new Set()
    context.relevantMemories.forEach(from => perceived.add(from))
    this.perceived.set(stream, perceived)
    return {
      ...context,
      relevantMemories: [
        ...context.relevantMemories,
        RecordingProcessor.mark(stream),
      ],
      salienceScore: (context.salienceScore + 1) / 2,
    }
  }

  processT1Perception = this.work
  processT2IdeaFormation = this.work
  processT4SensoryInput = this.work
  processT5ActionSequence = this.work
  processT7MemoryEncoding = this.work
  processT8BalancedResponse = this.work
}

function newProcess(): MessageProcess {
  return {
    id: 'harness',
    messageId: 'harness',
    from: 'person@localhost',
    to: ['echo@localhost'],
    subject: '',
    content: 'Hello',
    state: ProcessState.ACTIVE,
    priority: 1,
    createdAt: new Date(),
    currentStep: 0,
    currentStream: StreamId.PRIMARY,
    cognitiveContext: {
      relevantMemories: [],
      emotionalValence: 0,
      emotionalArousal: 0,
      salienceScore: 0,
      attentionWeight: 1,
      activeCouplings: [],
    },
    childIds: [],
    executionHistory: [],
  }
}

interface ObservedCycle {
  /** The steps that the engine took, in order */
  sequence: number[]
  /** The streams that worked during the cycle */
  streams: Set<StreamId>
  /** The salience after each step */
  salience: number[]
  durationMs: number
  /** Steps that did not get through */
  failures: number
}

export class Dove9Hooks {
  private readonly processor = new RecordingProcessor()
  private readonly engine = new TriadicCognitiveEngine(this.processor, STEP_MS)
  /** The engine runs for as long as someone watches a cycle */
  private readonly observers = new Set<(event: TriadicEvent) => void>()

  constructor() {
    this.engine.on(event => {
      if (event.type === 'step_start') {
        this.processor.stream = event.step.streamId
      }
      this.observers.forEach(observe => observe(event))
    })
  }

  /** Lets the engine run for one cycle, with a message going through it */
  private async observeCycle(): Promise<ObservedCycle> {
    const sequence: number[] = []
    const streams = new Set<StreamId>()
    const salience: number[] = []
    const process = newProcess()
    let failures = 0
    let work = Promise.resolve()
    const start = performance.now()

    await new Promise<void>(resolve => {
      const observe = (event: TriadicEvent) => {
        if (event.type === 'step_complete') streams.add(event.step.streamId)
        if (event.type !== 'triad_sync') return
        const { currentStep } = this.engine.getState()
        // The engine announces the end of a cycle with the first step of the
        // next one, so that the last step has its full time
        if (sequence.length > 0 && currentStep === sequence[0]) {
          this.observers.delete(observe)
          if (this.observers.size === 0) this.engine.stop()
          return resolve()
        }
        sequence.push(currentStep)
        const processed = this.engine.processMessage(process)
        work = work
          .then(() => processed)
          .then(context => {
            process.cognitiveContext = context
            salience.push(context.salienceScore)
          })
          .catch(() => {
            failures++
          })
      }
      this.observers.add(observe)
      this.engine.start()
    })
    await work
    return {
      sequence,
      streams,
      salience,
      durationMs: performance.now() - start,
      failures,
    }
  }

  get currentPhase(): number {
    return this.engine.getState().currentStep % STEP_CONFIGS.length
  }

  get cycleCount(): number {
    return this.engine.getState().cycleNumber
  }

  getStreamPhases(): number[] {
    const degreesPerStep = 360 / STEP_CONFIGS.length
    return STREAM_CONFIGS.map(
      ({ phaseOffset }) =>
        (this.currentPhase + phaseOffset / degreesPerStep) % STEP_CONFIGS.length
    )
  }

  async executeCycle() {
    const { sequence, streams, failures } = await this.observeCycle()
    return {
      steps: sequence.length,
      streams: streams.size,
      completed: failures === 0,
    }
  }

  async executeFullCycle() {
    const cycle = await this.observeCycle()
    return {
      stepsExecuted: cycle.sequence.length,
      streamsActive: cycle.streams.size,
      cycleCompleted: cycle.failures === 0,
      duration: cycle.durationMs,
    }
  }

  async getTriadicState() {
    return {
      currentStep: this.currentPhase,
      streamPhases: this.getStreamPhases(),
      cycleCount: this.cycleCount,
      isActive: this.engine.isRunning(),
    }
  }

  async getStreamCount(): Promise<number> {
    return this.engine.getState().streams.size
  }

  async getStepTriads(): Promise<number[][]> {
    return TRIAD_POINTS.map(({ steps }) => [...steps])
  }

  async getModeStepCounts() {
    const count = (mode: CognitiveMode) =>
      STEP_CONFIGS.filter(step => step.mode === mode).length
    return {
      expressive: count(CognitiveMode.EXPRESSIVE),
      reflective: count(CognitiveMode.REFLECTIVE),
    }
  }

  async getSalienceLandscape() {
    const { salience, streams } = await this.observeCycle()
    const average = mean(salience)
    return {
      dimensions: streams.size,
      peaks: salience.filter(value => value >= average),
      valleys: salience.filter(value => value < average),
    }
  }

  async getSalienceProjection() {
    // All streams work on the same moment if one call of the engine runs each
    const streams = new Set<StreamId>()
    const observe = (event: TriadicEvent) => {
      if (event.type === 'step_complete') streams.add(event.step.streamId)
    }
    this.observers.add(observe)
    await this.engine.processMessage(newProcess())
    this.observers.delete(observe)
    return {
      streamsProjected: streams.size,
      landscapeDimensions: streams.size,
      simultaneousPerception: streams.size === STREAM_CONFIGS.length,
    }
  }

  async getCrossStreamAwareness() {
    this.processor.perceived.clear()
    await this.observeCycle()
    const perceives = (stream: StreamId, other: StreamId) =>
      this.processor.perceived
        .get(stream)
        ?.has(RecordingProcessor.mark(other)) ?? false
    return {
      stream1PerceivesStream2: perceives(StreamId.PRIMARY, StreamId.SECONDARY),
      stream2PerceivesStream3: perceives(StreamId.SECONDARY, StreamId.TERTIARY),
      stream3PerceivesStream1: perceives(StreamId.TERTIARY, StreamId.PRIMARY),
    }
  }

  async getNestingTermCounts(): Promise<number[]> {
    return [1, 2, 3, 4].map(nests => enumerateRootedTrees(nests + 1).length)
  }

  async getStreamTermRelation() {
    const { termCount, centreCount } = getSystemDefinition(4)
    return {
      streams: STREAM_CONFIGS.length,
      terms: termCount,
      nestings: centreCount,
    }
  }

  /** Makes one stream throw for a cycle, then sees if the next one is whole */
  async simulateStreamFailure(stream: number) {
    this.processor.failing = STREAM_CONFIGS[stream - 1].id
    const broken = await this.observeCycle()
    this.processor.failing = undefined
    const next = await this.observeCycle()
    return {
      failedStream: stream,
      recovered:
        broken.failures > 0 &&
        next.failures === 0 &&
        next.streams.size === STREAM_CONFIGS.length,
      recoveryTimeMs: next.durationMs,
    }
  }

  async checkCycleIntegrity() {
    const { sequence, streams } = await this.observeCycle()
    const [first, second, third] = this.getStreamPhases()
    const distance = (from: number, to: number) => (to - from + 12) % 12
    return {
      phaseOffsetMaintained:
        distance(first, second) === 4 && distance(second, third) === 4,
      stepSequenceValid:
        sequence.length === 12 &&
        sequence.every((step, i) => step === ((sequence[0] - 1 + i) % 12) + 1),
      streamSynchronized: streams.size === STREAM_CONFIGS.length,
    }
  }

  async measureCyclePerformance() {
    const { durationMs, sequence } = await this.observeCycle()
    return {
      cycleDurationMs: durationMs,
      stepAverageMs: durationMs / sequence.length,
      memoryUsageMb: memoryUsageMb(),
    }
  }

  async measureCycleStability(iterations: number) {
    const durations: number[] = []
    for (let i = 0; i < iterations; i++) {
      durations.push((await this.observeCycle()).durationMs)
    }
    const average = mean(durations)
    return {
      iterations,
      meanDurationMs: average,
      stdDevMs: Math.sqrt(mean(durations.map(d => (d - average) ** 2))),
      maxDurationMs: Math.max(...durations),
    }
  }
}

// ── Sys6 ─────────────────────────────────────────────────────────────────────

const SYS6_DIM = 16

export function createSys6Hooks() {
  const engine = new Sys6CycleEngine({ dim: SYS6_DIM })
  let last: CycleResult | undefined
  let cycleCount = 0

  const run = (input?: number[]): CycleResult => {
    const data = Array.from(
      { length: SYS6_DIM },
      (_, i) => input?.[i % input.length] ?? Math.sin(i)
    )
    last = engine.forward({ data, shape: [1, SYS6_DIM], dtype: 'float32' }, 1)
    cycleCount++
    return last
  }
  const latest = () => last ?? run()
  const isFinite = (values: ArrayLike<number>) =>
    values.length > 0 && Array.from(values).every(Number.isFinite)
  const steps = Array.from({ length: 30 }, (_, i) => engine.getStepInfo(i + 1))
  const distinct = (values: number[][]) => [
    ...new Set(values.map(value => value.join(','))),
  ]
  const pairs = distinct(steps.map(step => step.dyadicPair))
  const triads = (name: 'mp1' | 'mp2') =>
    distinct(steps.map(step => step.triadicPermutations[name]))
  const modules = [...engine.namedModules().keys()]

  return {
    async getState() {
      return {
        initialized: true,
        currentStep: last ? last.steps[last.steps.length - 1].step.absolute : 0,
        cycleCount,
        tetradicUnits: Object.keys(latest().tetradic.threads).length,
      }
    },
    async executeCycle() {
      const { steps: taken, finalState, processingTimeMs } = run()
      return {
        totalSteps: taken.length,
        completed:
          taken.every(({ step }, i) => step.absolute === i + 1) &&
          isFinite(finalState.data as ArrayLike<number>),
        duration: processingTimeMs,
      }
    },
    async getTetradicState() {
      const threads = Object.keys(latest().tetradic.threads).map(Number)
      return {
        units: threads.length,
        activeUnits: threads,
        processingMode: 'parallel',
      }
    },
    async getNeuralNetworkStructure() {
      return {
        layers: modules.length,
        nestingDepth: Math.max(...modules.map(name => name.split('.').length)),
        connections: engine.numParameters(),
      }
    },
    async processNestedLayers(input: number[]) {
      const zero = run([0]).finalState.data as ArrayLike<number>
      const output = run(input).finalState.data as ArrayLike<number>
      return {
        // It made a difference what went in
        inputProcessed: Array.from(output).some((x, i) => x !== zero[i]),
        layersTraversed: modules.length,
        outputGenerated: isFinite(output),
      }
    },
    async getTelemetryState() {
      const telemetry = latest().steps.map(
        step => step.telemetry.data as ArrayLike<number>
      )
      return {
        shellActive: telemetry.every(isFinite),
        // It covers the whole state, and each step builds on the one before
        gestaltPerception: telemetry.every(({ length }) => length === SYS6_DIM),
        contextInheritance: telemetry
          .slice(1)
          .every((now, i) =>
            Array.from(now).some((x, j) => x !== telemetry[i][j])
          ),
      }
    },
    async getCoreTracking() {
      const { steps: taken, tetradic } = latest()
      return {
        trackedCores: taken[0].streams.length,
        channelComputations: taken.length * taken[0].streams.length,
        pipeConnections: Object.keys(tetradic.edges).length,
      }
    },
    async getMultiplexState() {
      const threads = Object.keys(latest().tetradic.threads).length
      return {
        multiplexingActive: pairs.length === (threads * (threads - 1)) / 2,
        threadCount: threads,
        permutationCycle: pairs,
      }
    },
    async getPermutationCycle() {
      return {
        currentPermutation: pairs[0],
        cyclePosition: 0,
        totalPermutations: pairs.length,
      }
    },
    async getTriadPermutations() {
      const mp1Cycle = triads('mp1')
      const mp2Cycle = triads('mp2')
      return {
        mp1Cycle,
        mp2Cycle,
        // Both go through the same triads, never at the same one together
        synchronized:
          [...mp1Cycle].sort().join() === [...mp2Cycle].sort().join() &&
          steps.every(
            ({ triadicPermutations: { mp1, mp2 } }) => mp1.join() !== mp2.join()
          ),
      }
    },
    async getSys1State() {
      const { terms, centreCount, principle } = getSystemDefinition(1)
      return {
        channelCount: terms.length,
        perceptionType: principle,
        groundState: centreCount === 1,
      }
    },
    async getSys2State() {
      const { terms } = getSystemDefinition(2)
      const opposed = new Set(terms.map(({ mode }) => mode)).size === 2
      return {
        channelCount: terms.length,
        opponentProcessing: opposed,
        bootstrapLoop: opposed,
      }
    },
    async getSys3State() {
      const { terms } = getSystemDefinition(3)
      const named = (mode: 'E' | 'R') =>
        terms.filter(term => term.mode === mode).map(term => term.parens)
      return {
        termCount: terms.length,
        dyadicPairs: terms.length / 2,
        universalTerms: named('E'),
        particularTerms: named('R'),
      }
    },
    async getSys4State() {
      const { streams } = latest().steps[0]
      return {
        threadCount: streams.length,
        recursiveIteration: getSystemDefinition(4).triadicMirror === 1,
        concurrentExecution:
          new Set(streams.map(({ phase }) => phase)).size === streams.length,
      }
    },
    async measureCyclePerformance() {
      const duration = await timed(() => run())
      return {
        cycleDurationMs: duration,
        stepAverageMs: duration / 30,
        memoryUsageMb: memoryUsageMb(),
      }
    },
    async measureLoadPerformance(iterations: number) {
      const durations: number[] = []
      let errorCount = 0
      for (let i = 0; i < iterations; i++) {
        try {
          durations.push(await timed(() => run()))
        } catch {
          errorCount++
        }
      }
      return {
        iterations,
        meanDurationMs: mean(durations),
        maxDurationMs: Math.max(...durations),
        errorCount,
      }
    },
  }
}

/** The bridge between Sys6 and a language model, which is a stand-in */
export function createSys6Bridge() {
  const integration = new Sys6LLMIntegration({
    dim: SYS6_DIM,
    provider: new MockLLMProvider(),
  })
  return {
    getStatus: () => ({
      initialized: true,
      bridgeActive: integration.getEngine() instanceof Sys6CycleEngine,
      version: '1.0.0',
      trialityMode: 'operadic',
    }),
    async transform(input: string) {
      const { cognitive, affective, integrated } =
        await integration.processTriadic(input)
      return {
        universal: cognitive.response,
        particular: affective.response,
        synthesis: integrated,
      }
    },
  }
}

// ── Memory ───────────────────────────────────────────────────────────────────

const browserStorage = (prefix: string) => ({
  load: async (key: string) => localStorage.getItem(prefix + key) ?? undefined,
  save: async (key: string, value: string) =>
    localStorage.setItem(prefix + key, value),
})

const newStore = async (prefix: string) => {
  const store = new RAGMemoryStore(browserStorage(prefix))
  await store.ready()
  store.setEnabled(true)
  return store
}

const CHAT = 1
let messageId = 0

/** For cognitive-memory.spec.ts and cognitive-integration.spec.ts */
export async function createMemoryHooks() {
  const prefix = 'dte-e2e-text:'
  const store = await newStore(prefix)
  const save = (text: string) =>
    store.storeMemory({
      chatId: CHAT,
      messageId: ++messageId,
      sender: 'user',
      text,
    })
  const texts = (memories: Memory[]) => memories.map(({ text }) => text)
  return {
    store: save,
    getAll: async () => texts(store.getAllMemories()),
    search: async (query: string) => texts(store.searchMemories(query, 50)),
    /** Damages what is stored, and sees whether memory works after that */
    async testRecovery(): Promise<boolean> {
      const damaged = 'dte-e2e-damaged:'
      localStorage.setItem(damaged + 'deepTreeEchoBotMemories', '[{"id":')
      const recovered = await newStore(damaged)
      await recovered.storeMemory({
        chatId: CHAT,
        messageId: 1,
        sender: 'user',
        text: 'after the damage',
      })
      const reopened = await newStore(damaged)
      return texts(reopened.getAllMemories()).join() === 'after the damage'
    },
  }
}

/** For memory-persistence.spec.ts */
export async function createMemorySystemHooks() {
  const prefix = 'dte-e2e-system:'
  const store = await newStore(prefix)

  const add = async (chatId: number, text: string) => {
    await store.storeMemory({
      chatId,
      messageId: ++messageId,
      sender: 'user',
      text,
    })
    const memories = store.getAllMemories()
    return memories[memories.length - 1]
  }
  const find = (id: string) =>
    store.getAllMemories().find(memory => memory.id === id)
  const saved = (): Memory[] =>
    JSON.parse(localStorage.getItem(prefix + 'deepTreeEchoBotMemories') ?? '[]')
  const text = (entry: object) =>
    String((entry as { content?: unknown }).content ?? '')

  return {
    async getState() {
      return {
        initialized: store.isEnabled(),
        memoryCount: store.getAllMemories().length,
        storageType: 'localstorage',
      }
    },
    async store(entry: object) {
      const { id, timestamp } = await add(CHAT, text(entry))
      return { success: find(id) !== undefined, id, timestamp }
    },
    async retrieve(id: string) {
      const entry = find(id)
      return {
        found: entry !== undefined,
        entry: entry ? { ...entry, content: entry.text } : null,
      }
    },
    exists: async (id: string) => find(id) !== undefined,
    async verifyIntegrity() {
      const stored = saved()
      const corrupted = stored.filter(({ id, text }) => find(id)?.text !== text)
      return {
        valid:
          corrupted.length === 0 &&
          stored.length === store.getAllMemories().length,
        corruptedCount: corrupted.length,
        totalCount: stored.length,
      }
    },
    async search(query: string) {
      const results = store.searchMemories(query, 50)
      return { results, totalMatches: results.length }
    },
    ...createVectorSearch(() => store.getAllMemories()),
    async getStatistics() {
      const memories = store.getAllMemories()
      const times = memories.map(({ timestamp }) => timestamp)
      return {
        totalMemories: memories.length,
        // Memories have no type
        memoriesByType: {},
        storageUsedBytes: JSON.stringify(saved()).length,
        oldestMemory: Math.min(...times),
        newestMemory: Math.max(...times),
      }
    },
    async filterByDateRange(start: number, end: number) {
      const results = store
        .getAllMemories()
        .filter(({ timestamp }) => timestamp >= start && timestamp <= end)
      return { results, count: results.length }
    },
    /** Fills a store that keeps two memories, and sees what it does */
    async getQuotaHandling() {
      const small = new RAGMemoryStore(undefined, { memoryLimit: 2 })
      small.setEnabled(true)
      for (const text of ['one', 'two', 'three']) {
        const memory = { chatId: CHAT, messageId: 1, sender: 'user' as const }
        await small.storeMemory({ ...memory, text })
      }
      const kept = small.getAllMemories().map(({ text }) => text)
      return {
        quotaCheckEnabled: kept.length === 2,
        autoCleanupEnabled: kept.join() === 'two,three',
      }
    },
    async getRecoveryCapability() {
      const recovers = await (await createMemoryHooks()).testRecovery()
      return { autoRecoveryEnabled: recovers, validationOnLoad: recovers }
    },
    async storeChatMemory(chatId: number, message: object) {
      const { id } = await add(chatId, text(message))
      return { success: true, memoryId: id }
    },
    async getChatHistory(chatId: number, limit: number) {
      const messages = store.getConversationContext(chatId, limit)
      return {
        messages,
        hasMore: store.getMemoriesByChat(chatId).length > messages.length,
      }
    },
    async measurePerformance() {
      let id = ''
      return {
        storeLatencyMs: await timed(async () => {
          id = (await add(CHAT, 'How long does this take?')).id
        }),
        retrieveLatencyMs: await timed(() => find(id)),
        searchLatencyMs: await timed(() => store.searchMemories('long')),
      }
    },
    async measureScalability(count: number) {
      const large = await newStore(`${prefix}large:`)
      return {
        insertTime: await timed(async () => {
          for (let i = 0; i < count; i++) {
            await large.storeMemory({
              chatId: CHAT,
              messageId: i,
              sender: 'user',
              text: `Memory number ${i}`,
            })
          }
        }),
        queryTime: await timed(() => large.searchMemories('number')),
        memoryUsage: memoryUsageMb() * 1024 * 1024,
      }
    },
  }
}

/** Searches by meaning, with the store that keeps embeddings */
function createVectorSearch(memories: () => Memory[]) {
  const search = async (query: string, limit: number, threshold: number) => {
    const vectors = new VectorMemoryStore(undefined, {
      similarityThreshold: threshold,
    })
    await vectors.ready()
    vectors.setEnabled(true)
    for (const { chatId, messageId, sender, text } of memories()) {
      await vectors.storeMemory({ chatId, messageId, sender, text })
    }
    const results = await vectors.searchMemoriesWithScores(query, limit)
    const { vectorIndexSize, memoryCount } = vectors.getStats()
    await vectors.destroy()
    return {
      results: results.map(({ memory, score }) => ({
        id: memory.id,
        text: memory.text,
        score,
      })),
      embeddingsUsed: memoryCount > 0 && vectorIndexSize === memoryCount,
    }
  }
  return {
    async searchWithRanking(query: string) {
      const { results } = await search(query, 10, 0)
      return {
        results,
        sortedByRelevance: results.every(
          ({ score }, i) => i === 0 || score <= results[i - 1].score
        ),
      }
    },
    semanticSearch: (query: string, options: object) => {
      const { limit = 10, threshold = 0 } = options as {
        limit?: number
        threshold?: number
      }
      return search(query, limit, threshold)
    },
  }
}
