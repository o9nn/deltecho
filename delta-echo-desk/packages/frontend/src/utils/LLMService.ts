import {
  DEFAULT_ANTHROPIC_MODEL,
  anthropicHeaders,
} from 'deep-tree-echo-core/dist/cognitive/providers/anthropic-wire.js'
import { modelFetch } from 'deep-tree-echo-core/dist/cognitive/providers/model-fetch.js'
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

interface SearchResult {
  text: string
  sources: string[]
}

const searchPrompt = (query: string) =>
  `Search the web for the following, and answer in a few sentences:\n${query}`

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

      const response = await modelFetch(config.apiEndpoint, {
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
    const response = await modelFetch(config.apiEndpoint, {
      method: 'POST',
      headers: anthropicHeaders(config.apiKey),
      body: JSON.stringify({
        model: this.claudeModel(config),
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

  private get host(): string {
    return new URL(this.config.apiEndpoint).hostname
  }

  /** Whether the service can search the web while it answers */
  public canSearchWeb(): boolean {
    return ['api.anthropic.com', 'api.openai.com'].includes(this.host)
  }

  /** Answer a question from what is on the web, naming the sources */
  public async searchWeb(query: string): Promise<string> {
    const { text, sources } =
      this.host === 'api.anthropic.com'
        ? await this.searchWithClaude(query)
        : await this.searchWithOpenAI(query)
    return [text, ...[...new Set(sources)].slice(0, 5)].join('\n')
  }

  private async post(url: string, headers: object, body: object): Promise<any> {
    const response = await modelFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(await describeFailure(response))
    return response.json()
  }

  private async searchWithClaude(query: string): Promise<SearchResult> {
    const messages: object[] = [{ role: 'user', content: searchPrompt(query) }]
    let container: string | undefined
    // A long search pauses, and goes on when it is sent back as it is
    for (let turn = 0; turn < 4; turn++) {
      const data = await this.post(
        this.config.apiEndpoint,
        anthropicHeaders(this.config.apiKey),
        {
          model: this.claudeModel(this.config),
          max_tokens: 16000,
          messages,
          container,
          tools: [
            { type: 'web_search_20260318', name: 'web_search', max_uses: 3 },
          ],
        }
      )
      container = data.container?.id ?? container
      if (data.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: data.content })
        continue
      }
      if (data.stop_reason === 'refusal') {
        throw new Error('The model declined to answer')
      }
      const texts = data.content.filter((block: any) => block.type === 'text')
      return {
        text: texts.map((block: any) => block.text).join(''),
        sources: texts.flatMap((block: any) =>
          (block.citations ?? []).map(({ url }: { url: string }) => url)
        ),
      }
    }
    throw new Error('The search took too long')
  }

  private async searchWithOpenAI(query: string): Promise<SearchResult> {
    const data = await this.post(
      'https://api.openai.com/v1/responses',
      { Authorization: `Bearer ${this.config.apiKey}` },
      {
        model: this.config.model || 'gpt-4o-mini',
        input: searchPrompt(query),
        tools: [{ type: 'web_search' }],
      }
    )
    const texts = data.output
      .flatMap((item: any) => item.content ?? [])
      .filter((part: any) => part.type === 'output_text')
    return {
      text: texts.map((part: any) => part.text).join(''),
      sources: texts.flatMap((part: any) =>
        (part.annotations ?? []).flatMap(
          ({ url }: { url?: string }) => url ?? []
        )
      ),
    }
  }

  private claudeModel({ model }: LLMConfig): string {
    return model?.startsWith('claude-') ? model : DEFAULT_ANTHROPIC_MODEL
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
