import { runtime } from '@deltachat-desktop/runtime-interface'
import { ConnectorRegistry } from '../ConnectorRegistry'
import { ClaudeConnector } from '../connectors/ClaudeConnector'
import type { AIConnectorConfig } from '../connectors/BaseConnector'

jest.mock('@deltachat-desktop/runtime-interface', () => ({
  runtime: {
    getDesktopSettings: jest.fn(),
    setDesktopSetting: jest.fn(),
  },
}))
jest.mock('../MemoryPersistenceLayer', () => ({
  MemorySystem: {
    on: jest.fn(),
    initialize: jest.fn(),
    shutdown: jest.fn(),
    addMemory: jest.fn(),
    searchMemories: jest.fn(async () => []),
  },
}))

const claude: AIConnectorConfig = {
  id: 'claude',
  name: 'Claude',
  type: 'claude',
  apiKey: 'test-key',
  systemPrompt: 'Be kind.',
  capabilities: [],
  personalityTraits: {},
}

describe('ConnectorRegistry', () => {
  it('restores the companions saved in the settings', async () => {
    jest.mocked(runtime.getDesktopSettings).mockResolvedValue({
      aiConnectors: JSON.stringify([claude, { ...claude, id: 'claude-2' }]),
    } as any)
    const registry = ConnectorRegistry.getInstance()

    // Two components may ask at the same time
    await Promise.all([registry.initialize(), registry.initialize()])

    expect(registry.getAllConnectors()).toHaveLength(2)
    expect(runtime.getDesktopSettings).toHaveBeenCalledTimes(1)
    expect(runtime.setDesktopSetting).not.toHaveBeenCalled()
  })
})

describe('ClaudeConnector', () => {
  const requests: any[] = []
  let reply: object

  beforeEach(() => {
    requests.length = 0
    globalThis.fetch = jest.fn(async (_url: string, init: RequestInit) => {
      requests.push({ ...init, body: JSON.parse(init.body as string) })
      return { ok: true, json: async () => reply }
    }) as any
  })

  const answer = (content: object[], stop_reason = 'end_turn') => ({
    id: 'msg_1',
    content: [{ type: 'thinking', thinking: '' }, ...content],
    stop_reason,
    usage: { input_tokens: 3, output_tokens: 4 },
  })

  it('answers from the text blocks, with the system prompt apart from the turns', async () => {
    reply = answer([{ type: 'text', text: 'Hello' }])
    const connector = new ClaudeConnector(claude)

    const response = await connector.sendMessage('chat', 'Hi')

    expect(response.content).toBe('Hello')
    const { body, headers } = requests.at(-1)
    expect(body.system).toBe('Be kind.')
    expect(body.messages).toEqual([{ role: 'user', content: 'Hi' }])
    expect(body).not.toHaveProperty('temperature')
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true')
  })

  it('reports the function that Claude asks for', async () => {
    reply = answer(
      [{ type: 'tool_use', id: 't', name: 'weather', input: { city: 'Rome' } }],
      'tool_use'
    )
    const connector = new ClaudeConnector(claude)

    const response = await connector.sendMessage('chat', 'Weather in Rome?', [
      { name: 'weather', description: 'Weather', parameters: {} },
    ])

    expect(response.functionCall).toEqual({
      name: 'weather',
      arguments: '{"city":"Rome"}',
    })
  })

  it('uses a key that was changed after it was created', async () => {
    reply = answer([{ type: 'text', text: 'Hello' }])
    const connector = new ClaudeConnector(claude)
    connector.updateConfig({ apiKey: 'new-key' })

    await connector.sendMessage('chat', 'Hi')

    expect(requests.at(-1).headers['x-api-key']).toBe('new-key')
  })
})
