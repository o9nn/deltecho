import {
  InMemoryStorage,
  LLMService,
  PersonaCore,
  RAGMemoryStore,
  type MemoryStorage,
} from 'deep-tree-echo-core';

/**
 * The mind behind every channel. The orchestrator creates one set and shares it,
 * so that a model configured once is used everywhere and the persona and
 * memories are the same whichever way someone gets in touch.
 */
export interface CognitiveServices {
  llmService: LLMService;
  memoryStore: RAGMemoryStore;
  personaCore: PersonaCore;
}

export function createCognitiveServices(
  storage: MemoryStorage = new InMemoryStorage()
): CognitiveServices {
  const memoryStore = new RAGMemoryStore(storage);
  memoryStore.setEnabled(true);
  return {
    llmService: new LLMService(),
    memoryStore,
    personaCore: new PersonaCore(storage),
  };
}

export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * What was said before the current message in one conversation, oldest first.
 * The current message is expected to have been stored already and is left out.
 */
export function previousTurns(
  memoryStore: RAGMemoryStore,
  conversationId: number,
  limit = 10
): Turn[] {
  return memoryStore
    .getConversationContext(conversationId, limit + 1)
    .slice(0, -1)
    .map((memory) => ({
      role: memory.sender === 'bot' ? 'assistant' : 'user',
      content: memory.text,
    }));
}

export function transcript(turns: Turn[]): string {
  if (turns.length === 0) return '(this is the start of the conversation)';
  return turns
    .map(({ role, content }) => `${role === 'user' ? 'Them' : 'You'}: ${content}`)
    .join('\n');
}
