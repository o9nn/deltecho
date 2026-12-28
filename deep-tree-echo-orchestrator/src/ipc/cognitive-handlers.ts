// @ts-nocheck
/**
 * Cognitive IPC Handlers
 *
 * Registers handlers for cognitive operations via IPC.
 * Connects the IPC server to the CognitiveOrchestrator.
 */

import { getLogger, type PersonaCore, type RAGMemoryStore } from "deep-tree-echo-core";
import { ipcConversation } from "../conversation-id.js";
import type { IPCCognition } from "./ipc-cognition.js";
import type { IPCServer } from "./server.js";
import {
  IPCMessageType,
  type CognitiveProcessRequest,
  type CognitiveProcessResponse,
  type CognitiveQuickProcessRequest,
  type CognitiveStateSnapshot,
  type EmotionalStateSnapshot,
  type EmotionalStateUpdateRequest,
  type GetHistoryRequest,
  type GetHistoryResponse,
  type ExportConversationRequest,
  type ExportConversationResponse,
  type ImportConversationRequest,
  type CognitiveStatistics,
  type MemorySearchRequest,
  type MemorySearchResponse,
  type MemoryStoreRequest,
  type MemoryStoreResponse,
  type MemoryContextRequest,
  type MemoryContextResponse,
  type PersonaInfo,
  type PersonaUpdateRequest,
} from "./types.js";

const log = getLogger("deep-tree-echo-orchestrator/CognitiveHandlers");

/**
 * Dependencies for cognitive handlers
 */
export interface CognitiveHandlerDependencies {
  cognitiveOrchestrator: IPCCognition;
  personaCore?: PersonaCore;
  memoryStore?: RAGMemoryStore;
  entelechyIntegration?: EntelechyHandlerDependency;
}

/**
 * Minimal surface of the EntelechyIntegration needed by the IPC handlers
 */
export interface EntelechyHandlerDependency {
  isRunning: () => boolean;
  takeSnapshot: () => any;
  getLastSnapshot: () => any | null;
  describeState: () => string;
}

/**
 * Convert internal emotional state to protocol format
 */
function toEmotionalStateSnapshot(emotionalState: any): EmotionalStateSnapshot {
  return {
    joy: emotionalState.joy ?? 0,
    sadness: emotionalState.sadness ?? 0,
    anger: emotionalState.anger ?? 0,
    fear: emotionalState.fear ?? 0,
    surprise: emotionalState.surprise ?? 0,
    disgust: emotionalState.disgust ?? 0,
    contempt: emotionalState.contempt ?? 0,
    interest: emotionalState.interest ?? 0,
    dominant: emotionalState.dominant ?? "neutral",
    valence: emotionalState.valence ?? 0,
    arousal: emotionalState.arousal ?? 0,
  };
}

/**
 * Convert internal cognitive state to protocol format
 */
function toCognitiveStateSnapshot(
  state: any,
  emotionalState: any,
): CognitiveStateSnapshot {
  return {
    activeStreams: (state.activeStreams || []).map((s: any) => ({
      id: s.id || "stream",
      phase: s.phase || "idle",
      status: s.status || "active",
    })),
    emotionalState: toEmotionalStateSnapshot(emotionalState),
    currentPhase: state.currentPhase ?? 0,
    cycleNumber: state.cycleNumber ?? state.sys6State?.cycleNumber ?? 0,
  };
}

/**
 * Register all cognitive handlers on the IPC server
 */
export function registerCognitiveHandlers(
  ipcServer: IPCServer,
  deps: CognitiveHandlerDependencies,
): void {
  const { cognitiveOrchestrator, personaCore, memoryStore, entelechyIntegration } = deps;

  log.info("Registering cognitive IPC handlers...");

  // ============================================================================
  // Cognitive Operations
  // ============================================================================

  /**
   * Process a message through the cognitive system
   */
  ipcServer.registerHandler(
    'cognitive_process',
    async (
      payload: CognitiveProcessRequest,
    ): Promise<CognitiveProcessResponse> => {
      log.debug(`Processing message: ${payload.message.substring(0, 50)}...`);

      if (payload.chatId) {
        cognitiveOrchestrator.setChatId(payload.chatId);
      }

      const result = await cognitiveOrchestrator.processMessage(
        payload.message,
        {
          skipSentiment: payload.skipSentiment,
          skipMemory: payload.skipMemory,
        },
      );

      const state = cognitiveOrchestrator.getState();
      const emotionalState = cognitiveOrchestrator.getEmotionalState();

      // Map internal types to protocol types
      const sentiment = result.response.metadata?.sentiment;
      const emotion = result.response.metadata?.emotion;

      return {
        response: {
          role: "assistant",
          content: result.response.content,
          metadata: {
            sentiment: sentiment
              ? {
                  polarity: sentiment.polarity ?? 0,
                  subjectivity: 0.5, // Default subjectivity
                  label:
                    sentiment.polarity > 0
                      ? "positive"
                      : sentiment.polarity < 0
                        ? "negative"
                        : "neutral",
                }
              : undefined,
            emotion: emotion
              ? {
                  dominant: emotion.dominant ?? "neutral",
                  scores: {
                    joy: emotion.joy ?? 0,
                    sadness: emotion.sadness ?? 0,
                    anger: emotion.anger ?? 0,
                    fear: emotion.fear ?? 0,
                    surprise: emotion.surprise ?? 0,
                  },
                }
              : undefined,
          },
        },
        metrics: {
          totalTime: result.metrics.totalTime,
          steps: [
            { name: "memory", duration: result.metrics.memoryTime ?? 0 },
            { name: "inference", duration: result.metrics.inferenceTime ?? 0 },
            { name: "sentiment", duration: result.metrics.sentimentTime ?? 0 },
          ],
        },
        state: toCognitiveStateSnapshot(state, emotionalState),
      };
    },
  );

  /**
   * Quick process - returns just the response text
   */
  ipcServer.registerHandler(
    'cognitive_quick_process',
    async (
      payload: CognitiveQuickProcessRequest,
    ): Promise<{ response: string }> => {
      if (payload.chatId) {
        cognitiveOrchestrator.setChatId(payload.chatId);
      }

      const response = await cognitiveOrchestrator.quickProcess(
        payload.message,
      );
      return { response };
    },
  );

  /**
   * Get current cognitive state
   */
  ipcServer.registerHandler(
    'cognitive_get_state',
    async (): Promise<CognitiveStateSnapshot> => {
      const state = cognitiveOrchestrator.getState();
      const emotionalState = cognitiveOrchestrator.getEmotionalState();
      return toCognitiveStateSnapshot(state, emotionalState);
    },
  );

  /**
   * Get emotional state
   */
  ipcServer.registerHandler(
    'cognitive_get_emotional_state',
    async (): Promise<any> => {
      const emotionalState = cognitiveOrchestrator.getEmotionalState();
      return toEmotionalStateSnapshot(emotionalState);
    },
  );

  /**
   * Update emotional state
   */
  ipcServer.registerHandler(
    'cognitive_update_emotional_state',
    async (
      payload: EmotionalStateUpdateRequest,
    ): Promise<EmotionalStateSnapshot> => {
      await cognitiveOrchestrator.updateEmotionalState(payload.emotions);
      const emotionalState = cognitiveOrchestrator.getEmotionalState();
      return toEmotionalStateSnapshot(emotionalState);
    },
  );

  /**
   * Get message history
   */
  ipcServer.registerHandler(
    'cognitive_get_history',
    async (payload: GetHistoryRequest): Promise<GetHistoryResponse> => {
      const history = cognitiveOrchestrator.getMessageHistory();
      const limit = payload.limit || 100;

      const messages = history.slice(-limit).map((msg: any) => ({
        role: msg.role,
        content: msg.content,
        timestamp: msg.timestamp || Date.now(),
        metadata: msg.metadata,
      }));

      return {
        messages,
        totalCount: history.length,
      };
    },
  );

  /**
   * Clear message history
   */
  ipcServer.registerHandler(
    'cognitive_clear_history',
    async (): Promise<any> => {
      await cognitiveOrchestrator.clearHistory();
      return { cleared: true };
    },
  );

  /**
   * Export conversation
   */
  ipcServer.registerHandler(
    'cognitive_export',
    async (
      _payload: ExportConversationRequest,
    ): Promise<ExportConversationResponse> => {
      const exported = cognitiveOrchestrator.exportConversation();
      const state = cognitiveOrchestrator.getState();
      const emotionalState = cognitiveOrchestrator.getEmotionalState();

      return {
        messages: exported.messages.map((msg: any) => ({
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp || Date.now(),
          metadata: msg.metadata,
        })),
        state: toCognitiveStateSnapshot(state, emotionalState),
        chatId: exported.chatId,
        exportedAt: Date.now(),
      };
    },
  );

  /**
   * Import conversation
   */
  ipcServer.registerHandler(
    'cognitive_import',
    async (
      payload: ImportConversationRequest,
    ): Promise<{ imported: boolean }> => {
      // Convert protocol messages to internal format
      const messagesToImport = payload.messages.map(
        (
          msg: {
            role: string;
            content: string;
            timestamp: number;
            metadata?: Record<string, unknown>;
          },
          idx: number,
        ) => ({
          id: `imported_${Date.now()}_${idx}`,
          role: msg.role as "user" | "assistant" | "system",
          content: msg.content,
          timestamp: msg.timestamp,
          metadata: msg.metadata || {},
        }),
      );

      await cognitiveOrchestrator.importConversation({
        messages: messagesToImport,
        chatId: payload.chatId,
      });
      return { imported: true };
    },
  );

  /**
   * Get cognitive statistics
   */
  ipcServer.registerHandler(
    'cognitive_get_statistics',
    async (): Promise<any> => {
      const stats = cognitiveOrchestrator.getStatistics();
      return {
        messagesProcessed: stats.messagesProcessed ?? 0,
        averageResponseTime: stats.averageProcessingTime ?? 0,
        currentCognitiveLoad: stats.currentCognitiveLoad ?? 0,
        memoryUsage: process.memoryUsage().heapUsed,
        uptime: process.uptime(),
      };
    },
  );

  // ============================================================================
  // Memory Operations
  // ============================================================================

  if (memoryStore) {
    // Clients name chats by their own ids. Leaving one out means all memories,
    // which is acceptable because only local clients can connect.
    const conversation = (chatId?: number) =>
      chatId === undefined ? undefined : ipcConversation(chatId);

    ipcServer.registerHandler('memory_search', async (payload: any): Promise<any> => {
      const results = memoryStore
        .searchMemories(payload.query, payload.limit || 10, conversation(payload.chatId))
        .map(({ id, text, timestamp, sender }) => ({
          id,
          content: text,
          timestamp,
          metadata: { sender },
        }));
      return { results, totalFound: results.length };
    });

    ipcServer.registerHandler('memory_store', async (payload: any): Promise<any> => {
      if (!memoryStore.isEnabled()) return { stored: false };
      await memoryStore.storeMemory({
        chatId: ipcConversation(payload.chatId),
        messageId: Date.now(),
        text: payload.content,
        sender: 'user',
      });
      return { stored: true };
    });

    ipcServer.registerHandler('memory_get_context', async (payload: any): Promise<any> => ({
      context: memoryStore.retrieveRecentMemories(
        payload.limit || 10,
        conversation(payload.chatId)
      ),
      relevantMemories: [],
    }));

    ipcServer.registerHandler('memory_clear', async (payload: any): Promise<any> => {
      if (payload?.chatId === undefined) {
        await memoryStore.clearAllMemories();
      } else {
        await memoryStore.clearChatMemories(ipcConversation(payload.chatId));
      }
      return { cleared: true };
    });
  }

  // ============================================================================
  // Persona Operations
  // ============================================================================

  if (personaCore) {
    /**
     * Get persona info
     */
    ipcServer.registerHandler(
      'persona_get',
      async (): Promise<any> => {
        const emotionalState = personaCore.getEmotionalState();
        const cognitiveState = personaCore.getCognitiveState();
        const dominant = personaCore.getDominantEmotion();

        return {
          personality: personaCore.getPersonality(),
          emotionalState: {
            joy: emotionalState.joy ?? 0,
            sadness: emotionalState.sadness ?? 0,
            anger: emotionalState.anger ?? 0,
            fear: emotionalState.fear ?? 0,
            surprise: emotionalState.surprise ?? 0,
            disgust: emotionalState.disgust ?? 0,
            contempt: emotionalState.contempt ?? 0,
            interest: emotionalState.interest ?? 0,
            dominant: dominant.emotion,
            valence: 0,
            arousal: dominant.intensity,
          },
          cognitiveState: {
            creativity: cognitiveState.creativity ?? 0.5,
            analyticalDepth: cognitiveState.analyticalDepth ?? 0.5,
            empathy: cognitiveState.empathy ?? 0.5,
            curiosity: cognitiveState.curiosity ?? 0.5,
          },
          preferences: personaCore.getPreferences(),
        };
      },
    );

    /**
     * Update persona
     */
    ipcServer.registerHandler(
      'persona_update',
      async (_payload: PersonaUpdateRequest): Promise<PersonaInfo> => {
        // Note: PersonaCore doesn't have update methods exposed yet
        // This would need to be added to PersonaCore
        const emotionalState = personaCore.getEmotionalState();
        const cognitiveState = personaCore.getCognitiveState();
        const dominant = personaCore.getDominantEmotion();

        return {
          personality: personaCore.getPersonality(),
          emotionalState: {
            joy: emotionalState.joy ?? 0,
            sadness: emotionalState.sadness ?? 0,
            anger: emotionalState.anger ?? 0,
            fear: emotionalState.fear ?? 0,
            surprise: emotionalState.surprise ?? 0,
            disgust: emotionalState.disgust ?? 0,
            contempt: emotionalState.contempt ?? 0,
            interest: emotionalState.interest ?? 0,
            dominant: dominant.emotion,
            valence: 0,
            arousal: dominant.intensity,
          },
          cognitiveState: {
            creativity: cognitiveState.creativity ?? 0.5,
            analyticalDepth: cognitiveState.analyticalDepth ?? 0.5,
            empathy: cognitiveState.empathy ?? 0.5,
            curiosity: cognitiveState.curiosity ?? 0.5,
          },
          preferences: personaCore.getPreferences(),
        };
      },
    );

    /**
     * Get persona emotional state
     */
    ipcServer.registerHandler(
      'persona_get_emotional_state',
      async (): Promise<any> => {
        const emotionalState = personaCore.getEmotionalState();
        const dominant = personaCore.getDominantEmotion();

        return {
          joy: emotionalState.joy ?? 0,
          sadness: emotionalState.sadness ?? 0,
          anger: emotionalState.anger ?? 0,
          fear: emotionalState.fear ?? 0,
          surprise: emotionalState.surprise ?? 0,
          disgust: emotionalState.disgust ?? 0,
          contempt: emotionalState.contempt ?? 0,
          interest: emotionalState.interest ?? 0,
          dominant: dominant.emotion,
          valence: 0,
          arousal: dominant.intensity,
        };
      },
    );

    /**
     * Get persona cognitive state
     */
    ipcServer.registerHandler(
      'persona_get_cognitive_state',
      async (): Promise<any> => {
        const cognitiveState = personaCore.getCognitiveState();
        return {
          creativity: cognitiveState.creativity ?? 0.5,
          analyticalDepth: cognitiveState.analyticalDepth ?? 0.5,
          empathy: cognitiveState.empathy ?? 0.5,
          curiosity: cognitiveState.curiosity ?? 0.5,
        };
      },
    );
  }

  // ============================================================================
  // Entelechy Operations
  // ============================================================================

  if (entelechyIntegration) {
    registerEntelechyHandlers(ipcServer, entelechyIntegration);
  }

  log.info("Cognitive IPC handlers registered successfully");
}

/**
 * Register the entelechy emergence IPC handlers on the IPC server.
 *
 * Exposed separately so the orchestrator can wire entelechy observability
 * even when the full cognitive handler set is not registered.
 */
export function registerEntelechyHandlers(
  ipcServer: IPCServer,
  entelechyIntegration: EntelechyHandlerDependency,
): void {
  /**
   * Get the latest entelechy emergence state (full cognitive snapshot)
   * so desktop apps can display emergence level, score, and narrative.
   */
  ipcServer.registerHandler(
    'entelechy_get_state',
    async (): Promise<any> => {
      const snapshot =
        entelechyIntegration.getLastSnapshot() ??
        entelechyIntegration.takeSnapshot();
      return {
        running: entelechyIntegration.isRunning(),
        snapshot,
        entelechy: snapshot?.entelechy ?? null,
        description: entelechyIntegration.describeState(),
      };
    },
  );

  log.info("Entelechy IPC handlers registered");
}
