import { getLogger } from '../../../shared/logger'

const log = getLogger('renderer/LLMService')

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface OpenAIRequestParams {
  model: string
  messages: ChatMessage[]
  temperature?: number
  max_tokens?: number
  top_p?: number
  frequency_penalty?: number
  presence_penalty?: number
  stream?: boolean
}

export interface LLMConfig {
  apiKey: string
  apiEndpoint: string
  model?: string
  temperature?: number
  maxTokens?: number
}

export class LLMService {
  private static instance: LLMService
  private config: LLMConfig = {
    apiKey: '',
    apiEndpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    temperature: 0.7,
    maxTokens: 1000,
  }

  private constructor() {}

  public static getInstance(): LLMService {
    if (!LLMService.instance) {
      LLMService.instance = new LLMService()
    }
    return LLMService.instance
  }

  public setConfig(config: Partial<LLMConfig>): void {
    this.config = { ...this.config, ...config }
  }

  public async generateResponse(
    messages: ChatMessage[],
    overrideConfig?: Partial<LLMConfig>
  ): Promise<string> {
    try {
      const config = { ...this.config, ...overrideConfig }

      // Servers on this computer, such as Ollama, need no key
      const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(config.apiEndpoint).hostname
      )
      if (!config.apiKey && !isLocal) {
        throw new Error('API Key is not configured')
      }

      if (new URL(config.apiEndpoint).hostname === 'api.anthropic.com') {
        return await this.askClaude(messages, config)
      }

      const requestPayload: OpenAIRequestParams = {
        model: config.model || 'gpt-4o-mini',
        messages,
        temperature: config.temperature,
        max_tokens: config.maxTokens,
      }

      const response = await fetch(config.apiEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
        },
        body: JSON.stringify(requestPayload),
      })

      if (!response.ok) {
        throw new Error(await describeFailure(response))
      }

      const data = await response.json()
      return data.choices[0].message.content
    } catch (error) {
      log.error('Error generating response from LLM:', error)
      throw error
    }
  }

  /**
   * Claude has its own request format, accepts no sampling parameters, and
   * thinks before it answers. Thinking counts towards max_tokens.
   */
  private async askClaude(
    messages: ChatMessage[],
    config: LLMConfig
  ): Promise<string> {
    const response = await fetch(config.apiEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: config.model?.startsWith('claude-')
          ? config.model
          : 'claude-opus-5-6',
        max_tokens: (config.maxTokens ?? 1000) + 8192,
        system: messages.find(({ role }) => role === 'system')?.content,
        messages: messages.filter(({ role }) => role !== 'system'),
      }),
    })
    if (!response.ok) {
      throw new Error(await describeFailure(response))
    }

    const data: {
      content: Array<{ type: string; text?: string }>
      stop_reason: string
    } = await response.json()
    if (data.stop_reason === 'refusal') {
      throw new Error('The model declined to answer')
    }
    return data.content
      .map(block => (block.type === 'text' ? block.text : ''))
      .join('')
  }

  public async generateResponseWithContext(
    userInput: string,
    conversationHistory: string,
    systemPrompt: string
  ): Promise<string> {
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: systemPrompt,
      },
    ]

    // Add conversation history as context if available
    if (conversationHistory && conversationHistory.trim().length > 0) {
      messages.push({
        role: 'user',
        content: `Here is the recent conversation history for context:\n${conversationHistory}\n\nPlease keep this in mind when responding to my next message.`,
      })

      messages.push({
        role: 'assistant',
        content:
          "I'll keep this conversation context in mind when responding to your next message.",
      })
    }

    // Add the current user message
    messages.push({
      role: 'user',
      content: userInput,
    })

    return this.generateResponse(messages)
  }
}

async function describeFailure(response: Response): Promise<string> {
  // Proxies and gateways do not always answer in JSON
  const detail = await response.json().catch(() => response.statusText)
  return `API Error: ${response.status} - ${JSON.stringify(detail)}`
}
