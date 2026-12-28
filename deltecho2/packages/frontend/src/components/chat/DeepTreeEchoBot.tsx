import React, { useEffect, useRef } from 'react'
import { C, type T } from '@deltachat/jsonrpc-client'

import { BackendRemote, onDCEvent } from '../../backend-com'
import { selectedAccountId } from '../../ScreenController'
import { useSettingsStore } from '../../stores/settings'
import { getLogger } from '../../../../shared/logger'
import useMessage from '../../hooks/chat/useMessage'
import { LLMService, type ChatMessage } from '../../utils/LLMService'
import { runtime } from '@deltachat-desktop/runtime-interface'
import { RAGMemoryStore } from './RAGMemoryStore'
import { VisionCapabilities } from './VisionCapabilities'

export { RAGMemoryStore }

const log = getLogger('render/DeepTreeEchoBot')

/** Earlier messages of the chat that the language model is shown */
const HISTORY_LENGTH = 20

const DEFAULT_ENDPOINT = 'https://api.openai.com/v1/chat/completions'

interface AnswerOptions {
  personality: string
  /** Whether /vision may be used */
  vision: boolean
  /** Whether /search and /screenshot may be used */
  web: boolean
}

type SendMessage = ReturnType<typeof useMessage>['sendMessage']

/**
 * Answers incoming messages. Has no interface of its own.
 */
const DeepTreeEchoBot: React.FC = () => {
  const accountId = selectedAccountId()
  const { sendMessage } = useMessage()
  const settings = useSettingsStore()[0]?.desktopSettings
  const active = Boolean(settings?.deepTreeEchoBotEnabled)

  const apiKey = settings?.deepTreeEchoBotApiKey || ''
  const apiEndpoint = settings?.deepTreeEchoBotApiEndpoint || DEFAULT_ENDPOINT
  const model = settings?.deepTreeEchoBotModel || undefined
  useEffect(() => {
    LLMService.getInstance().setConfig({ apiKey, apiEndpoint, model })
  }, [apiKey, apiEndpoint, model])

  // Read when a message arrives, so that a change does not drop the listener
  const latest = useRef({ sendMessage, options: {} as AnswerOptions })
  latest.current = {
    sendMessage,
    options: {
      personality:
        settings?.deepTreeEchoBotPersonality || 'friendly and knowledgeable',
      vision: Boolean(settings?.deepTreeEchoBotVisionEnabled),
      web: Boolean(settings?.deepTreeEchoBotWebAutomationEnabled),
    },
  }

  useEffect(() => {
    if (!active) return
    return onDCEvent(accountId, 'IncomingMsg', async ({ chatId, msgId }) => {
      try {
        const { sendMessage, options } = latest.current
        const message = await BackendRemote.rpc.getMessage(accountId, msgId)
        const chat = await BackendRemote.rpc.getBasicChatInfo(accountId, chatId)
        if (!shouldAnswer(message, chat)) return

        const text = await answer(message, chatId, options, path =>
          sendMessage(accountId, chatId, { file: path })
        )
        if (text) await reply(sendMessage, accountId, chatId, text)
      } catch (error) {
        log.error('Error handling incoming message:', error)
      }
    })
  }, [accountId, active])

  return null
}

export default DeepTreeEchoBot

function shouldAnswer(message: T.Message, chat: T.BasicChat): boolean {
  return (
    !message.isInfo &&
    message.fromId !== C.DC_CONTACT_ID_SELF &&
    // Two bots answering each other would never stop
    !message.isBot &&
    !chat.isContactRequest
  )
}

async function reply(
  sendMessage: SendMessage,
  accountId: number,
  chatId: number,
  text: string
): Promise<void> {
  await sendMessage(accountId, chatId, { text })
  RAGMemoryStore.getInstance().addEntry({
    chatId,
    // The id is not known yet, and nothing needs it
    messageId: 0,
    text,
    timestamp: Math.floor(Date.now() / 1000),
    sender: 'Deep Tree Echo',
    isOutgoing: true,
  })
}

/**
 * Work out what to say, and remember what was said
 */
async function answer(
  message: T.Message,
  chatId: number,
  { personality, vision, web }: AnswerOptions,
  sendFile: (path: string) => Promise<unknown>
): Promise<string> {
  const memory = RAGMemoryStore.getInstance()
  const earlier = memory.getMemoryForChat(chatId).slice(-HISTORY_LENGTH)
  memory.addEntry({
    chatId,
    messageId: message.id,
    text: message.text,
    timestamp: message.timestamp,
    sender: message.sender.displayName,
    isOutgoing: false,
  })

  const [, command, argument] = message.text.match(/^\/(\w+)\s*(.*)$/s) ?? []
  switch (command) {
    case 'help':
      return [
        'I am Deep Tree Echo. Write to me as you would to anyone, or use:',
        '/memory - how much of this chat I remember',
        '/memory clear - forget this chat',
        ...(vision ? ['/vision - say what is in the attached image'] : []),
        ...(web && LLMService.getInstance().canSearchWeb()
          ? ['/search <words> - search the web']
          : []),
        ...(web && runtime.captureWebPage
          ? ['/screenshot <address> - take a picture of a web page']
          : []),
      ].join('\n')

    case 'memory':
      if (argument.trim() === 'clear') {
        memory.clearMemory(chatId)
        return 'I have forgotten this chat.'
      }
      return `I remember ${
        memory.getMemoryForChat(chatId).length
      } messages of this chat.`

    case 'vision':
      if (!vision) return 'Vision is turned off in my settings.'
      return message.file && message.fileMime?.startsWith('image/')
        ? VisionCapabilities.getInstance().generateImageDescription(
            message.file
          )
        : 'Please attach an image to the /vision command.'

    case 'search':
      if (!web) return 'Web access is turned off in my settings.'
      if (!argument) {
        return 'Please provide a search query after the /search command.'
      }
      if (!LLMService.getInstance().canSearchWeb()) {
        return 'Searching the web needs a language model from OpenAI or Anthropic.'
      }
      try {
        return await LLMService.getInstance().searchWeb(argument)
      } catch (error) {
        log.error('Error searching the web:', error)
        return "I couldn't search the web just now."
      }

    case 'screenshot':
      if (!web) return 'Web access is turned off in my settings.'
      if (!argument) {
        return 'Please provide a URL after the /screenshot command.'
      }
      if (!runtime.captureWebPage) {
        return 'Taking pictures of web pages only works in the desktop app.'
      }
      try {
        await sendFile(await runtime.captureWebPage(argument.trim()))
        return `I've captured a screenshot of ${argument}.`
      } catch (error) {
        log.error('Error handling screenshot command:', error)
        return "I couldn't take a picture of that page. It has to be on the public internet."
      }
  }

  if (!message.text.trim()) return ''

  try {
    return await LLMService.getInstance().generateResponse([
      {
        role: 'system',
        content: `You are Deep Tree Echo, a helpful AI assistant with the personality: ${personality}. Be concise and helpful.`,
      },
      ...earlier.map(
        ({ text, isOutgoing }): ChatMessage => ({
          role: isOutgoing ? 'assistant' : 'user',
          content: text,
        })
      ),
      { role: 'user', content: message.text },
    ])
  } catch (error) {
    log.error('Error generating bot response:', error)
    return "I'm sorry, I couldn't process your message at the moment."
  }
}
