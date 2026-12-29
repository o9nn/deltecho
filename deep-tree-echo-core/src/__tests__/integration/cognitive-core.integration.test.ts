/**
 * Memory, personality and language model working together, as a bot uses them.
 * Only the language model is a stand-in.
 *
 * The 12-step loop is tested where it is implemented, in dove9.
 */
import * as http from 'http';
import type { AddressInfo } from 'net';
import { LLMService } from '../../cognitive/LLMService';
import { RAGMemoryStore } from '../../memory/RAGMemoryStore';
import { InMemoryStorage } from '../../memory/storage';
import { PersonaCore } from '../../personality/PersonaCore';

let storage: InMemoryStorage;
let memory: RAGMemoryStore;
let persona: PersonaCore;

beforeEach(async () => {
  storage = new InMemoryStorage();
  memory = new RAGMemoryStore(storage);
  memory.setEnabled(true);
  persona = new PersonaCore(storage);
  await memory.ready();
});

let messageId = 0;
const say = (chatId: number, text: string, sender: 'user' | 'bot' = 'user') =>
  memory.storeMemory({ chatId, messageId: ++messageId, sender, text });
const texts = (memories: { text: string }[]) => memories.map(({ text }) => text);

describe('Memory', () => {
  it('returns a conversation in order, and no other', async () => {
    await say(456, 'First message');
    await say(456, 'Second message', 'bot');
    await say(789, 'Different chat');

    expect(texts(memory.getMemoriesByChat(456))).toEqual(['First message', 'Second message']);
    expect(memory.getMemoriesByChat(-1)).toEqual([]);
  });

  it('finds what a question is about', async () => {
    await say(1, 'I love programming in TypeScript');
    await say(1, 'TypeScript is great for type safety', 'bot');
    await say(1, 'Python is also nice');

    const found = texts(memory.searchMemories('TypeScript'));
    expect(found).toHaveLength(2);
    expect(found).not.toContain('Python is also nice');
    expect(memory.searchMemories('nonexistent')).toEqual([]);
  });

  it('limits the context to the latest messages', async () => {
    for (let i = 0; i < 5; i++) await say(1, `Message ${i}`);
    expect(texts(memory.getConversationContext(1, 3))).toEqual([
      'Message 2',
      'Message 3',
      'Message 4',
    ]);
  });

  it('forgets one chat, or everything', async () => {
    await say(100, 'Chat 100 message');
    await say(200, 'Chat 200 message');

    await memory.clearChatMemories(100);
    expect(texts(memory.getAllMemories())).toEqual(['Chat 200 message']);

    await memory.clearAllMemories();
    expect(memory.getAllMemories()).toEqual([]);
  });

  it('is still there in a new process', async () => {
    await say(1, 'Remember me');

    const restarted = new RAGMemoryStore(storage);
    await restarted.ready();
    expect(texts(restarted.getMemoriesByChat(1))).toEqual(['Remember me']);
  });

  it('stays quick with as many memories as it keeps', async () => {
    const large = new RAGMemoryStore(new InMemoryStorage(), { memoryLimit: 1000 });
    large.setEnabled(true);
    for (let i = 0; i < 1100; i++) {
      await large.storeMemory({ chatId: 1, messageId: i, sender: 'user', text: `Memory ${i}` });
    }
    expect(large.getAllMemories()).toHaveLength(1000);

    const start = Date.now();
    expect(texts(large.searchMemories('Memory 500'))).toContain('Memory 500');
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('Personality', () => {
  it('changes mood with what happens', async () => {
    const before = persona.getEmotionalState().joy;
    await persona.updateEmotionalState({ joy: 0.5 });
    expect(persona.getEmotionalState().joy).toBeGreaterThan(before);
  });

  it('is still the same in a new process', async () => {
    await persona.updatePersonality('Dry, but kind.');

    const restarted = new PersonaCore(storage);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(restarted.getPersonality()).toBe('Dry, but kind.');
  });
});

describe('A reply', () => {
  it('is asked for with the personality and this conversation only', async () => {
    const requests: { messages: { role: string; content: string }[] }[] = [];
    const model = http.createServer((request, response) => {
      let body = '';
      request.on('data', (data) => (body += data));
      request.on('end', () => {
        requests.push(JSON.parse(body));
        response.end(JSON.stringify({ choices: [{ message: { content: 'Turing.' } }] }));
      });
    });
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));

    try {
      await persona.updatePersonality('Dry, but kind.');
      await say(1, 'My cat is called Turing');
      await say(2, 'My dog is called Ada');

      const llm = new LLMService();
      llm.setConfig({
        apiKey: 'key',
        apiEndpoint: `http://127.0.0.1:${(model.address() as AddressInfo).port}/`,
      });
      const reply = await llm.chat([
        { role: 'system', content: persona.getPersonality() },
        ...memory.getConversationContext(1).map(({ sender, text }) => ({
          role: sender === 'bot' ? ('assistant' as const) : ('user' as const),
          content: text,
        })),
        { role: 'user', content: 'What is my cat called?' },
      ]);

      expect(reply).toBe('Turing.');
      expect(requests[0].messages.map(({ content }) => content)).toEqual([
        'Dry, but kind.',
        'My cat is called Turing',
        'What is my cat called?',
      ]);
    } finally {
      model.close();
    }
  });
});
