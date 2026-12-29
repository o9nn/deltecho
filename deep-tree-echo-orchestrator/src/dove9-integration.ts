/**
 * Dove9 Integration for Deep Tree Echo Orchestrator
 *
 * Integrates the Dove9 cognitive OS into the orchestrator,
 * replacing the simple email processing with the full triadic
 * cognitive loop architecture.
 *
 * This module:
 * - Creates a Dove9System instance
 * - Bridges Dovecot emails to Dove9 processes
 * - Routes Dove9 responses back through DeltaChat
 * - Provides metrics and monitoring
 */

import { getLogger, LLMService, RAGMemoryStore, PersonaCore } from 'deep-tree-echo-core';
import { createCognitiveServices, type CognitiveServices } from './cognitive-services.js';
import { emailConversation } from './conversation-id.js';
import { EmailMessage } from './dovecot-interface/milter-server.js';
import { createDove9System, StreamId, type Dove9System, type MessageProcess } from 'dove9';

const log = getLogger('deep-tree-echo-orchestrator/Dove9Integration');

interface KernelMetrics {
  processedMessages: number;
  averageResponseTime: number;
  activeStreams: number;
  totalCycles: number;
}

/** What each of the three streams stands for */
const STREAM_FUNCTIONS: Record<StreamId, string> = {
  [StreamId.PRIMARY]: 'cognitive',
  [StreamId.SECONDARY]: 'affective',
  [StreamId.TERTIARY]: 'relevance',
};

/** Chats have no address, so their messages come from one of these */
const CHAT_SENDER = 'conversation:';

function conversationOf(sender: string): number {
  return sender.startsWith(CHAT_SENDER)
    ? Number(sender.slice(CHAT_SENDER.length))
    : emailConversation(sender);
}

/**
 * Adapter to make LLMService compatible with Dove9's interface
 */
class LLMServiceAdapter {
  private llmService: LLMService;

  constructor(llmService: LLMService) {
    this.llmService = llmService;
  }

  async generateResponse(prompt: string, context: string[]): Promise<string> {
    const result = await this.llmService.generateFullParallelResponse(
      `${prompt}\n\nContext:\n${context.join('\n')}`,
      context
    );
    return result.integratedResponse;
  }

  async generateParallelResponse(
    prompt: string,
    history: string[]
  ): Promise<{
    integratedResponse: string;
    cognitiveResponse?: string;
    affectiveResponse?: string;
    relevanceResponse?: string;
  }> {
    return this.llmService.generateFullParallelResponse(prompt, history);
  }
}

/**
 * Adapter to make RAGMemoryStore compatible with Dove9's interface
 */
class MemoryStoreAdapter {
  private memoryStore: RAGMemoryStore;

  constructor(memoryStore: RAGMemoryStore) {
    this.memoryStore = memoryStore;
  }

  async storeMemory(memory: {
    chatId: number;
    messageId: number;
    sender: string;
    text: string;
  }): Promise<void> {
    await this.memoryStore.storeMemory({
      ...memory,
      sender: memory.sender as 'user' | 'bot',
    });
  }

  // Without a person there is nobody whose memories these may be
  retrieveRecentMemories(count: number, from?: string): string[] {
    return from ? this.memoryStore.retrieveRecentMemories(count, conversationOf(from)) : [];
  }

  async retrieveRelevantMemories(query: string, count: number, from?: string): Promise<string[]> {
    if (!from) return [];
    return this.memoryStore
      .searchMemories(query, count, conversationOf(from))
      .map((memory) => memory.text);
  }
}

/**
 * Adapter to make PersonaCore compatible with Dove9's interface
 */
class PersonaCoreAdapter {
  private personaCore: PersonaCore;

  constructor(personaCore: PersonaCore) {
    this.personaCore = personaCore;
  }

  getPersonality(): string {
    return this.personaCore.getPersonality();
  }

  getDominantEmotion(): { emotion: string; intensity: number } {
    return this.personaCore.getDominantEmotion();
  }

  async updateEmotionalState(stimuli: Record<string, number>): Promise<void> {
    await this.personaCore.updateEmotionalState(stimuli);
  }
}

/**
 * Configuration for Dove9 integration
 */
export interface Dove9IntegrationConfig {
  enabled: boolean;
  stepDuration: number;
  maxConcurrentProcesses: number;
  botEmailAddress: string;
  enableTriadicLoop: boolean;
}

const DEFAULT_CONFIG: Dove9IntegrationConfig = {
  enabled: true,
  stepDuration: 100,
  maxConcurrentProcesses: 50,
  botEmailAddress: 'echo@localhost',
  enableTriadicLoop: true,
};

/**
 * Response event data
 */
export interface Dove9Response {
  to: string;
  from: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  processId: string;
  cognitiveMetrics: {
    emotionalValence: number;
    emotionalArousal: number;
    salienceScore: number;
    activeCouplings: string[];
  };
}

/**
 * Dove9Integration
 *
 * Manages the Dove9 cognitive OS within the orchestrator.
 */
export class Dove9Integration {
  private config: Dove9IntegrationConfig;
  private dove9: Dove9System | null = null;
  private llmService: LLMService;
  private memoryStore: RAGMemoryStore;
  private personaCore: PersonaCore;
  private running: boolean = false;

  /** Those who asked for an answer, by process */
  private waiting = new Map<
    string,
    { resolve: (answer: string) => void; reject: (error: unknown) => void }
  >();
  private chatMessageCount = 0;

  // Event handlers
  private responseHandlers: ((response: Dove9Response) => void)[] = [];
  private metricsHandlers: ((metrics: KernelMetrics) => void)[] = [];

  constructor(
    config: Partial<Dove9IntegrationConfig> = {},
    services: CognitiveServices = createCognitiveServices()
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Initialize cognitive services
    this.memoryStore = services.memoryStore;
    this.personaCore = services.personaCore;
    this.llmService = services.llmService;
  }

  /**
   * Initialize Dove9 system
   */
  public async initialize(): Promise<void> {
    if (!this.config.enabled) {
      log.info('Dove9 integration disabled');
      return;
    }

    log.info('Initializing Dove9 cognitive OS...');

    // Create adapters
    const llmAdapter = new LLMServiceAdapter(this.llmService);
    const memoryAdapter = new MemoryStoreAdapter(this.memoryStore);
    const personaAdapter = new PersonaCoreAdapter(this.personaCore);

    // Create Dove9 system
    this.dove9 = createDove9System(llmAdapter, memoryAdapter, personaAdapter, {
      stepDuration: this.config.stepDuration,
      maxConcurrentProcesses: this.config.maxConcurrentProcesses,
      enableParallelCognition: this.config.enableTriadicLoop,
    });

    // Set up event handlers
    this.setupEventHandlers();

    log.info('Dove9 cognitive OS initialized');
  }

  /**
   * Set up Dove9 event handlers
   */
  private setupEventHandlers(): void {
    if (!this.dove9) return;

    // Handle response ready
    this.dove9.on(
      'response_ready',
      (data: {
        processId: string;
        originalMail: { from: string; messageId: string };
        response: { subject: string; body: string };
        cognitiveResult?: {
          emotionalValence?: number;
          emotionalArousal?: number;
          salienceScore?: number;
          activeCouplings?: string[];
          thoughtData?: { integrated?: string; response?: string };
        };
      }) => {
        const waiting = this.waiting.get(data.processId);
        if (waiting) {
          this.waiting.delete(data.processId);
          const { integrated, response } = data.cognitiveResult?.thoughtData ?? {};
          const answer = integrated || response;
          if (answer) waiting.resolve(answer);
          else waiting.reject(new Error('Dove9 had no thought to answer with'));
          return;
        }

        const response: Dove9Response = {
          to: data.originalMail.from,
          from: this.config.botEmailAddress,
          subject: data.response.subject,
          body: data.response.body,
          inReplyTo: data.originalMail.messageId,
          processId: data.processId,
          cognitiveMetrics: {
            emotionalValence: data.cognitiveResult?.emotionalValence || 0,
            emotionalArousal: data.cognitiveResult?.emotionalArousal || 0.5,
            salienceScore: data.cognitiveResult?.salienceScore || 0.5,
            activeCouplings: data.cognitiveResult?.activeCouplings || [],
          },
        };

        this.remember(response.to, 'bot', response.body).catch((error: unknown) =>
          log.error('Failed to remember a reply:', error)
        );

        // Notify handlers
        for (const handler of this.responseHandlers) {
          handler(response);
        }
      }
    );

    this.dove9.on('process_failed', (data: { processId: string; error: unknown }) => {
      this.waiting.get(data.processId)?.reject(data.error);
      this.waiting.delete(data.processId);
    });

    // Handle cycle completion
    this.dove9.on('cycle_complete', (data: { cycle: number }) => {
      log.debug(`Dove9 cycle ${data.cycle} complete`);

      // Notify metrics handlers
      const metrics = this.getMetrics();
      if (!metrics) return;
      for (const handler of this.metricsHandlers) {
        handler(metrics);
      }
    });

    // Handle triadic sync
    this.dove9.on('triad_sync', (triad: { timePoint: number }) => {
      log.debug(`Triadic convergence at time point ${triad.timePoint}`);
    });
  }

  /**
   * Start Dove9 integration
   */
  public async start(): Promise<void> {
    if (!this.dove9) {
      await this.initialize();
    }

    if (!this.dove9 || this.running) return;

    await this.dove9.start();
    this.running = true;

    log.info('Dove9 cognitive OS started');
  }

  /**
   * Stop Dove9 integration
   */
  public async stop(): Promise<void> {
    if (!this.dove9 || !this.running) return;

    await this.dove9.stop();
    this.running = false;
    this.waiting.forEach(({ reject }) => reject(new Error('Dove9 was stopped')));
    this.waiting.clear();

    log.info('Dove9 cognitive OS stopped');
  }

  /**
   * Answer a message of a conversation. What was said stays in the hands of the
   * caller: it is read from memory, but not stored there.
   */
  public async answer(text: string, conversationId: number): Promise<string> {
    if (!this.dove9 || !this.running) throw new Error('Dove9 is not running');
    const now = new Date();
    const { id } = await this.dove9.processMailMessage({
      messageId: `chat-message-${++this.chatMessageCount}`,
      from: `${CHAT_SENDER}${conversationId}`,
      to: [this.config.botEmailAddress],
      subject: '',
      body: text,
      headers: new Map(),
      timestamp: now,
      receivedAt: now,
      mailbox: 'INBOX',
    });
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  /**
   * Process an email through Dove9
   */
  public async processEmail(email: EmailMessage): Promise<MessageProcess | null> {
    if (!this.dove9) {
      log.warn('Dove9 not initialized, cannot process email');
      return null;
    }

    // Check if email is for the bot
    const isForBot = email.to.some(
      (addr) => addr.toLowerCase() === this.config.botEmailAddress.toLowerCase()
    );

    if (!isForBot) {
      return null;
    }

    log.info(`Processing email from ${email.from} through Dove9`);

    const { from, to, subject, body, headers, receivedAt } = email;
    const process = await this.dove9.processMailMessage({
      messageId: email.messageId || `msg_${Date.now()}`,
      from,
      to,
      subject,
      body,
      headers,
      timestamp: receivedAt,
      receivedAt,
      mailbox: 'INBOX',
    });
    await this.remember(from, 'user', `${subject}: ${body}`);
    return process;
  }

  private async remember(person: string, sender: 'user' | 'bot', text: string): Promise<void> {
    await this.memoryStore.storeMemory({
      chatId: emailConversation(person),
      messageId: Date.now(),
      sender,
      text,
    });
  }

  /**
   * Register response handler
   */
  public onResponse(handler: (response: Dove9Response) => void): void {
    this.responseHandlers.push(handler);
  }

  /**
   * Register metrics handler
   */
  public onMetrics(handler: (metrics: KernelMetrics) => void): void {
    this.metricsHandlers.push(handler);
  }

  /**
   * Configure LLM API keys
   */
  public configureApiKeys(keys: Record<string, string>): void {
    if (keys.general) {
      this.llmService.setConfig({ apiKey: keys.general });
    }
    log.info('API keys configured for Dove9');
  }

  /**
   * Get current metrics
   */
  public getMetrics(): KernelMetrics | null {
    if (!this.dove9) return null;
    const { processesCompleted, averageLatency, totalCycles } = this.dove9.getMetrics();
    const { streams } = this.dove9.getState();
    return {
      processedMessages: processesCompleted,
      averageResponseTime: averageLatency,
      activeStreams: [...streams.values()].filter(({ isActive }) => isActive).length,
      totalCycles,
    };
  }

  /**
   * Get active processes
   */
  public getActiveProcesses(): MessageProcess[] {
    return this.dove9?.getActiveProcesses() || [];
  }

  /**
   * Check if running
   */
  public isRunning(): boolean {
    return this.running;
  }

  /**
   * Get the Dove9 system
   */
  public getDove9System(): Dove9System | null {
    return this.dove9;
  }

  /**
   * Get cognitive state summary
   */
  public getCognitiveState(): {
    running: boolean;
    metrics: KernelMetrics | null;
    activeProcessCount: number;
    triadic: {
      currentStep: number;
      cycleNumber: number;
      streams: { id: string; mode: string; active: boolean }[];
    } | null;
  } {
    const metrics = this.getMetrics();
    const state = this.dove9?.getState();

    return {
      running: this.running,
      metrics,
      activeProcessCount: this.getActiveProcesses().length,
      triadic: state
        ? {
            currentStep: state.currentStep,
            cycleNumber: state.cycleNumber,
            streams: Array.from(state.streams.values()).map((s) => ({
              id: STREAM_FUNCTIONS[s.id],
              mode: STREAM_FUNCTIONS[s.id],
              active: s.isActive,
            })),
          }
        : null,
    };
  }
}
