import React from 'react'
import { render } from '@testing-library/react'

import DeepTreeEchoBot, { RAGMemoryStore } from '../DeepTreeEchoBot'
import { BackendRemote, onDCEvent } from '../../../backend-com'
import { useSettingsStore } from '../../../stores/settings'

const mockSendMessage = jest.fn().mockResolvedValue(undefined)

jest.mock('../../../backend-com', () => ({
  BackendRemote: {
    rpc: { getMessage: jest.fn(), getBasicChatInfo: jest.fn() },
  },
  onDCEvent: jest.fn(() => jest.fn()),
}))
jest.mock('../../../hooks/chat/useMessage', () => ({
  __esModule: true,
  default: () => ({ sendMessage: mockSendMessage }),
}))
jest.mock('../../../stores/settings', () => ({ useSettingsStore: jest.fn() }))
jest.mock('../../../ScreenController', () => ({ selectedAccountId: () => 1 }))

const settings = {
  deepTreeEchoBotEnabled: true,
  deepTreeEchoBotApiKey: 'key',
  deepTreeEchoBotApiEndpoint: 'https://llm.example/v1/chat/completions',
  deepTreeEchoBotPersonality: 'as calm as a pond',
}
const message = {
  id: 100,
  fromId: 10,
  text: 'Hello',
  timestamp: 5,
  isInfo: false,
  isBot: false,
  sender: { displayName: 'Ada' },
}

let requests: { url: string; body: any }[]

beforeEach(() => {
  jest.clearAllMocks()
  RAGMemoryStore.getInstance().clearMemory()
  ;(useSettingsStore as jest.Mock).mockReturnValue([
    { desktopSettings: settings },
  ])
  requests = []
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(init.body as string) })
    const content = `reply ${requests.length}`
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content } }] }),
    }
  }) as any
})

/** Render the bot and return a function that delivers a message to it */
function start() {
  render(<DeepTreeEchoBot />)
  const listener = (onDCEvent as jest.Mock).mock.calls[0][2]
  return (changes: object = {}, chat: object = {}, chatId = 1) => {
    ;(BackendRemote.rpc.getMessage as jest.Mock).mockResolvedValue({
      ...message,
      ...changes,
    })
    ;(BackendRemote.rpc.getBasicChatInfo as jest.Mock).mockResolvedValue({
      isContactRequest: false,
      ...chat,
    })
    return listener({ chatId, msgId: 100 })
  }
}

describe('DeepTreeEchoBot', () => {
  it('answers a message with the configured model and personality', async () => {
    await start()()
    expect(requests[0].url).toBe(settings.deepTreeEchoBotApiEndpoint)
    expect(requests[0].body.messages[0].content).toContain('calm as a pond')
    expect(mockSendMessage).toHaveBeenCalledWith(1, 1, { text: 'reply 1' })
  })

  it('remembers each chat, once and separately', async () => {
    const receive = start()
    await receive({ text: 'My cat is Turing' })
    await receive({ text: 'What is my cat called?' })
    await receive({ text: 'What is my cat called?' }, {}, 2)

    expect(requests[1].body.messages.slice(1)).toEqual([
      { role: 'user', content: 'My cat is Turing' },
      { role: 'assistant', content: 'reply 1' },
      { role: 'user', content: 'What is my cat called?' },
    ])
    expect(JSON.stringify(requests[2].body)).not.toContain('Turing')
  })

  it.each([
    ['its own messages', { fromId: 1 }, {}],
    ['info messages', { isInfo: true }, {}],
    ['other bots', { isBot: true }, {}],
    ['contact requests', {}, { isContactRequest: true }],
  ])('ignores %s', async (_what, changes, chat) => {
    await start()(changes, chat)
    expect(mockSendMessage).not.toHaveBeenCalled()
    expect(RAGMemoryStore.getInstance().getAllMemory()).toEqual([])
  })

  it('says so when the model cannot be reached', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline'))
    await start()()
    expect(mockSendMessage).toHaveBeenCalledWith(1, 1, {
      text: expect.stringContaining("couldn't process"),
    })
  })

  it('answers commands without asking the model', async () => {
    const receive = start()
    const say = async (text: string) => {
      await receive({ text })
      return mockSendMessage.mock.calls.at(-1)[2].text
    }
    expect(await say('/help')).not.toContain('/search')
    expect(await say('/search cats')).toContain('turned off')
    expect(await say('/memory')).toBe('I remember 5 messages of this chat.')
    expect(await say('/memory clear')).toContain('forgotten')
    expect(await say('/memory')).toBe('I remember 2 messages of this chat.')
    expect(requests).toEqual([])
  })

  it('offers what is turned on in the settings', async () => {
    ;(useSettingsStore as jest.Mock).mockReturnValue([
      {
        desktopSettings: {
          ...settings,
          deepTreeEchoBotApiEndpoint:
            'https://api.openai.com/v1/chat/completions',
          deepTreeEchoBotWebAutomationEnabled: true,
        },
      },
    ])
    const receive = start()
    await receive({ text: '/help' })
    await receive({ text: '/search' })
    const replies = mockSendMessage.mock.calls.map(([, , { text }]) => text)
    expect(replies[0]).toContain('/search')
    expect(replies[1]).toContain('Please provide a search query')
  })

  it('does not listen when disabled', () => {
    ;(useSettingsStore as jest.Mock).mockReturnValue([
      { desktopSettings: { ...settings, deepTreeEchoBotEnabled: false } },
    ])
    render(<DeepTreeEchoBot />)
    expect(onDCEvent).not.toHaveBeenCalled()
  })
})

describe('web access', () => {
  const allow = (more: object) =>
    (useSettingsStore as jest.Mock).mockReturnValue([
      {
        desktopSettings: {
          ...settings,
          deepTreeEchoBotWebAutomationEnabled: true,
          ...more,
        },
      },
    ])
  const reply = () => mockSendMessage.mock.calls.at(-1)[2].text
  const answerWith = (...answers: object[]) => {
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(init.body as string) })
      return { ok: true, json: async () => answers[requests.length - 1] }
    }) as any
  }

  it('searches with Claude, going on after a pause', async () => {
    allow({
      deepTreeEchoBotApiEndpoint: 'https://api.anthropic.com/v1/messages',
    })
    const paused = [{ type: 'server_tool_use', id: 'a' }]
    answerWith(
      { stop_reason: 'pause_turn', content: paused, container: { id: 'c' } },
      {
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text: 'It rains.',
            citations: [{ url: 'https://weather.example' }],
          },
        ],
      }
    )
    await start()({ text: '/search weather' })

    expect(reply()).toBe('It rains.\nhttps://weather.example')
    expect(requests[0].body.tools[0].name).toBe('web_search')
    expect(requests[1].body.container).toBe('c')
    expect(requests[1].body.messages.at(-1)).toEqual({
      role: 'assistant',
      content: paused,
    })
  })

  it('searches with OpenAI', async () => {
    allow({
      deepTreeEchoBotApiEndpoint: 'https://api.openai.com/v1/chat/completions',
    })
    answerWith({
      output: [
        { type: 'web_search_call' },
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: 'It rains.',
              annotations: [{ url: 'https://weather.example' }],
            },
          ],
        },
      ],
    })
    await start()({ text: '/search weather' })
    expect(reply()).toBe('It rains.\nhttps://weather.example')
    expect(requests[0].url).toBe('https://api.openai.com/v1/responses')
  })

  it('says what it needs where it cannot', async () => {
    allow({})
    const receive = start()
    await receive({ text: '/search weather' })
    expect(reply()).toContain('OpenAI or Anthropic')
    await receive({ text: '/screenshot example.org' })
    expect(reply()).toContain('desktop app')
    expect(requests).toHaveLength(0)
  })
})
