import type { CognitiveServices } from '../cognitive-services.js';
import { ipcConversation } from '../conversation-id.js';

interface ChatRecord {
  role: string;
  content: string;
  timestamp?: number;
}

/**
 * Gives IPC clients a conversation with the running orchestrator, in the shape
 * that the cognitive handlers expect.
 *
 * Clients share one connection-independent "current chat", chosen with
 * `chatId` in their requests. Their chats are kept apart from those with
 * Delta Chat and email correspondents.
 */
export class IPCCognition {
  private chatId: number | string = 0;
  private processed = 0;
  private totalTime = 0;

  constructor(
    private services: CognitiveServices,
    private respond: (text: string, conversationId: number) => Promise<string | null>
  ) {}

  setChatId(chatId: number | string): void {
    this.chatId = chatId;
  }

  async processMessage(text: string) {
    const startTime = Date.now();
    const content = (await this.respond(text, ipcConversation(this.chatId))) ?? '';
    const totalTime = Date.now() - startTime;
    this.processed++;
    this.totalTime += totalTime;
    return {
      response: { role: 'assistant', content, metadata: {} },
      metrics: { totalTime, inferenceTime: totalTime },
    };
  }

  async quickProcess(text: string): Promise<string> {
    return (await this.processMessage(text)).response.content;
  }

  getState() {
    return this.services.personaCore.getCognitiveState();
  }

  getEmotionalState() {
    return this.services.personaCore.getEmotionalState();
  }

  async updateEmotionalState(stimuli: Record<string, number>): Promise<void> {
    await this.services.personaCore.updateEmotionalState(stimuli);
  }

  getMessageHistory(): ChatRecord[] {
    return this.services.memoryStore
      .getMemoriesByChat(ipcConversation(this.chatId))
      .map(({ sender, text, timestamp }) => ({
        role: sender === 'bot' ? 'assistant' : 'user',
        content: text,
        timestamp,
      }));
  }

  async clearHistory(): Promise<void> {
    await this.services.memoryStore.clearChatMemories(ipcConversation(this.chatId));
  }

  exportConversation() {
    return { messages: this.getMessageHistory(), chatId: this.chatId };
  }

  async importConversation(data: {
    messages: ChatRecord[];
    chatId?: number | string;
  }): Promise<void> {
    if (data.chatId !== undefined) this.setChatId(data.chatId);
    for (const [index, { role, content }] of data.messages.entries()) {
      await this.services.memoryStore.storeMemory({
        chatId: ipcConversation(this.chatId),
        messageId: index,
        sender: role === 'assistant' ? 'bot' : 'user',
        text: content,
      });
    }
  }

  getStatistics() {
    return {
      messagesProcessed: this.processed,
      averageProcessingTime: this.processed ? this.totalTime / this.processed : 0,
    };
  }
}
