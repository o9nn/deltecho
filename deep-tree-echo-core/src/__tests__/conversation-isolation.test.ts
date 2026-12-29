import { RAGMemoryStore } from '../memory/RAGMemoryStore';
import { VectorMemoryStore } from '../memory/VectorMemoryStore';
import { InMemoryStorage } from '../memory/storage';
import { CoreSelfEngine } from '../core-self/CoreSelfEngine';

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));
const memory = (chatId: number, text: string) => ({
  chatId,
  messageId: 1,
  sender: 'user' as const,
  text,
});

describe('RAGMemoryStore', () => {
  it('stays enabled when enabled before stored state has loaded', async () => {
    const store = new RAGMemoryStore(new InMemoryStorage());
    store.setEnabled(true);
    await flush();
    expect(store.isEnabled()).toBe(true);
  });

  it('keeps memories that were stored while old ones were loading', async () => {
    const storage = new InMemoryStorage();
    await storage.save(
      'deepTreeEchoBotMemories',
      JSON.stringify([{ ...memory(1, 'old'), id: 'a', timestamp: 1 }])
    );
    const store = new RAGMemoryStore(storage);
    store.setEnabled(true);
    await store.storeMemory(memory(1, 'new'));
    expect(store.getMemoriesByChat(1).map((m) => m.text)).toEqual(['old', 'new']);
  });

  it('drops the oldest memories at the limit, even after a read', async () => {
    const storage = new InMemoryStorage();
    const store = new RAGMemoryStore(storage, { memoryLimit: 2 });
    store.setEnabled(true);
    for (const text of ['one', 'two', 'three', 'four']) {
      await store.storeMemory(memory(1, text));
      await flush();
      store.retrieveRecentMemories(1);
    }
    const saved = JSON.parse((await storage.load('deepTreeEchoBotMemories'))!);
    expect(saved.map((m: { text: string }) => m.text)).toEqual(['three', 'four']);
  });

  it('confines recall to one chat when asked', async () => {
    const store = new RAGMemoryStore(new InMemoryStorage());
    store.setEnabled(true);
    await store.storeMemory(memory(1, 'alice secret plan'));
    await store.storeMemory(memory(2, 'bob secret plan'));
    expect(store.retrieveRecentMemories(10, 2).join()).not.toContain('alice');
    expect(store.searchMemories('secret plan', 5, 2).map((m) => m.chatId)).toEqual([2]);
  });
});

describe('RAGMemoryStore search', () => {
  it('finds only memories that have something to do with the query', async () => {
    const store = new RAGMemoryStore(new InMemoryStorage());
    store.setEnabled(true);
    await store.storeMemory(memory(1, 'apples are red'));
    await store.storeMemory(memory(1, 'the sky is blue'));
    expect(store.searchMemories('red apples').map((m) => m.text)).toEqual(['apples are red']);
  });
});

describe('VectorMemoryStore', () => {
  it('confines semantic search and recall to one chat when asked', async () => {
    const store = new VectorMemoryStore(new InMemoryStorage());
    await store.ready();
    store.setEnabled(true);
    await store.storeMemory(memory(1, 'alice secret plan'));
    await store.storeMemory(memory(2, 'bob secret plan'));
    const hits = await store.searchMemoriesWithScores('secret plan', 5, 2);
    expect(hits.map((hit) => hit.memory.chatId)).toEqual([2]);
    expect(store.retrieveRecentMemories(10, 2).join()).not.toContain('alice');
    await store.destroy();
  });
});

describe('CoreSelfEngine conversations', () => {
  const engine = (apiInference: (messages: { content: string }[]) => Promise<string>) =>
    new CoreSelfEngine({
      lucy: { baseUrl: 'http://127.0.0.1:1', healthCheckInterval: 0, retries: 0 },
      apiInference,
    });

  it('answers through the configured model when Lucy is offline', async () => {
    const response = await engine(async () => 'from the model').processMessage('hi');
    expect(response).toMatchObject({ content: 'from the model', source: 'api-augmented' });
  });

  it('never shows one conversation to another', async () => {
    const prompts: string[] = [];
    const core = engine(async (messages) => {
      prompts.push(messages.map((m) => m.content).join('\n'));
      return 'ok';
    });
    await core.processMessage('alice secret plan', undefined, 'alice');
    await core.processMessage('hello', undefined, 'bob');
    await core.processMessage('go on', undefined, 'alice');
    expect(prompts[1]).not.toContain('secret');
    expect(prompts[2]).toContain('secret');
  });

  it('reports itself offline, and says so, when no engine can answer', async () => {
    const response = await engine(async () => {
      throw new Error('down');
    }).processMessage('hi');
    expect(response.source).toBe('fallback');
    expect(response.content).toMatch(/offline|unavailable/i);
  });
});
