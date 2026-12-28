import { getLogger } from '../../../../shared/logger'

const log = getLogger('render/DeepTreeEchoBot/RAGMemoryStore')

export interface MemoryEntry {
  chatId: number
  messageId: number
  text: string
  /** In seconds, as Delta Chat reports it */
  timestamp: number
  sender: string
  isOutgoing: boolean
}

/** Kept in localStorage, which holds a few megabytes */
const MAX_ENTRIES = 2000

/**
 * What was said in the chats that the Deep Tree Echo bot takes part in
 */
export class RAGMemoryStore {
  private static instance: RAGMemoryStore | undefined
  private memory: MemoryEntry[] = []
  private storageKey = 'deep-tree-echo-memory'

  private constructor() {
    this.loadFromStorage()
  }

  public static getInstance(): RAGMemoryStore {
    RAGMemoryStore.instance ??= new RAGMemoryStore()
    return RAGMemoryStore.instance
  }

  public addEntry(entry: MemoryEntry): void {
    this.memory = [...this.memory, entry].slice(-MAX_ENTRIES)
    this.saveToStorage()
  }

  public getMemoryForChat(chatId: number): MemoryEntry[] {
    return this.memory.filter(entry => entry.chatId === chatId)
  }

  public getAllMemory(): MemoryEntry[] {
    return [...this.memory]
  }

  public searchMemory(query: string): MemoryEntry[] {
    const lowerQuery = query.toLowerCase()
    return this.memory.filter(entry =>
      entry.text.toLowerCase().includes(lowerQuery)
    )
  }

  /** Forget one chat, or everything */
  public clearMemory(chatId?: number): void {
    this.memory =
      chatId === undefined
        ? []
        : this.memory.filter(entry => entry.chatId !== chatId)
    this.saveToStorage()
  }

  private saveToStorage(): void {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.memory))
    } catch (error) {
      log.error('Failed to save memory to storage:', error)
    }
  }

  private loadFromStorage(): void {
    try {
      const stored = localStorage.getItem(this.storageKey)
      if (stored) {
        this.memory = JSON.parse(stored)
      }
    } catch (error) {
      log.error('Failed to load memory from storage:', error)
    }
  }
}
