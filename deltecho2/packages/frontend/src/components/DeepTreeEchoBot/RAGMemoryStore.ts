import { RAGMemoryStore as CoreRAGMemoryStore } from 'deep-tree-echo-core/dist/memory/RAGMemoryStore.js'
import type { MemoryStorage } from 'deep-tree-echo-core/dist/memory/storage.js'
import { runtime } from '@deltachat-desktop/runtime-interface'

export type {
  Memory,
  ReflectionMemory,
} from 'deep-tree-echo-core/dist/memory/RAGMemoryStore.js'

type Settings = Awaited<ReturnType<typeof runtime.getDesktopSettings>>

/** The store names its data after the desktop settings that hold it */
const desktopSettings: MemoryStorage = {
  async load(key) {
    const value = (await runtime.getDesktopSettings())[key as keyof Settings]
    return value === undefined || value === null ? undefined : String(value)
  },
  async save(key, value) {
    await runtime.setDesktopSetting(key as keyof Settings, value)
  },
}

/**
 * The one memory of the app, kept in the desktop settings. All of its behaviour
 * is in deep-tree-echo-core.
 */
export class RAGMemoryStore extends CoreRAGMemoryStore {
  private static instance: RAGMemoryStore | undefined

  private constructor() {
    super(desktopSettings)
  }

  public static getInstance(): RAGMemoryStore {
    RAGMemoryStore.instance ??= new RAGMemoryStore()
    return RAGMemoryStore.instance
  }
}
