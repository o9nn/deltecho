// Claude Connector: A Masterpiece of Constitutional AI Integration
// Connects to Anthropic's Claude for thoughtful, ethical AI conversations

import {
  ANTHROPIC_HEALTH_CHECK_MODEL,
  DEFAULT_ANTHROPIC_MODEL,
  anthropicHeaders,
  anthropicMaxTokens,
  anthropicText,
} from 'deep-tree-echo-core/dist/cognitive/providers/anthropic-wire.js'
import {
  BaseConnector,
  AIConnectorConfig,
  AICapability,
  ConversationContext,
  FunctionDefinition,
  AIResponse,
} from './BaseConnector'
import { getLogger } from '@deltachat-desktop/shared/logger'

const MESSAGES_ENDPOINT = 'https://api.anthropic.com/v1/messages'

const log = getLogger(
  'render/components/AICompanionHub/connectors/ClaudeConnector'
)

// Claude-specific configuration options
export interface ClaudeConfig extends AIConnectorConfig {
  /** Length of the answer in tokens. Room to think is added on top. */
  maxTokens?: number
  constitutionalPrinciples?: string[]
}

interface ClaudeRequestMessage {
  role: 'user' | 'assistant'
  content: string
}

interface ClaudeResponse {
  id: string
  content: Array<{
    type: string
    text?: string
    name?: string
    input?: unknown
  }>
  stop_reason: string
  usage: { input_tokens: number; output_tokens: number }
}

/**
 * Claude Connector: Masterpiece of AI integration that connects to Anthropic's Claude API
 */
export class ClaudeConnector extends BaseConnector {
  constructor(config: ClaudeConfig) {
    super({
      ...config,
      capabilities: config.capabilities ?? [
        AICapability.TEXT_GENERATION,
        AICapability.CODE_GENERATION,
        AICapability.STRUCTURED_OUTPUT,
        AICapability.FUNCTION_CALLING,
      ],
      personalityTraits: config.personalityTraits ?? {
        thoughtfulness: 0.9,
        creativity: 0.7,
        precision: 0.8,
        helpfulness: 0.9,
        ethics: 0.95,
      },
    })
  }

  private get claudeConfig(): ClaudeConfig {
    return this.config
  }

  /**
   * Check the API key with the smallest request there is
   */
  async authenticate(): Promise<boolean> {
    try {
      if (!this.claudeConfig.apiKey) {
        throw new Error('Claude API key is required')
      }
      await this.request({
        model: ANTHROPIC_HEALTH_CHECK_MODEL,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'Hello' }],
      })

      this.authenticated = true
      this.emit('authenticated')
      return true
    } catch (error) {
      log.error('Claude authentication error:', error)
      this.authenticated = false
      this.emit('authenticationFailed', error)
      return false
    }
  }

  private async request(body: object): Promise<ClaudeResponse> {
    const response = await fetch(MESSAGES_ENDPOINT, {
      method: 'POST',
      headers: anthropicHeaders(this.claudeConfig.apiKey ?? ''),
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => undefined)
      throw new Error(
        `Claude API error: ${error?.error?.message || response.statusText}`
      )
    }
    return response.json()
  }

  /**
   * Split the conversation into the system prompt and the turns.
   *
   * Each user message adds the memories relevant to it as a system message, so
   * only the newest one applies. Neighbouring turns of one speaker, left behind
   * when a request failed, are joined.
   */
  private formatConversation(context: ConversationContext): {
    system: string
    messages: ClaudeRequestMessage[]
  } {
    const memories = context.messages
      .filter(({ role }) => role === 'system')
      .at(-1)?.content
    const messages: ClaudeRequestMessage[] = []

    for (const { role, content } of context.messages) {
      if (role === 'system' || content.trim() === '') continue

      const speaker = role === 'assistant' ? 'assistant' : 'user'
      const last = messages.at(-1)
      if (last?.role === speaker) {
        last.content += `\n\n${content}`
      } else {
        messages.push({ role: speaker, content })
      }
    }

    return {
      system: [
        this.claudeConfig.systemPrompt,
        ...(this.claudeConfig.constitutionalPrinciples ?? []),
        memories,
      ]
        .filter(Boolean)
        .join('\n\n'),
      messages,
    }
  }

  /**
   * Generate a response from Claude
   */
  async generateResponse(
    context: ConversationContext,
    functions: FunctionDefinition[] = []
  ): Promise<AIResponse> {
    try {
      const { system, messages } = this.formatConversation(context)
      const data = await this.request({
        model: this.claudeConfig.modelName || DEFAULT_ANTHROPIC_MODEL,
        max_tokens: anthropicMaxTokens(this.claudeConfig.maxTokens ?? 1024),
        messages,
        ...(system && { system }),
        ...(functions.length > 0 && {
          tools: functions.map(({ name, description, parameters }) => ({
            name,
            description,
            input_schema: parameters,
          })),
        }),
      })

      const call = data.content.find(({ type }) => type === 'tool_use')
      return {
        messageId: data.id,
        content:
          anthropicText(data) || (call ? `[Function call: ${call.name}]` : ''),
        usage: {
          promptTokens: data.usage.input_tokens,
          completionTokens: data.usage.output_tokens,
          totalTokens: data.usage.input_tokens + data.usage.output_tokens,
        },
        finishReason: call
          ? 'function_call'
          : data.stop_reason === 'max_tokens'
            ? 'length'
            : 'stop',
        functionCall: call?.name
          ? { name: call.name, arguments: JSON.stringify(call.input) }
          : undefined,
      }
    } catch (error) {
      log.error('Claude response generation error:', error)
      throw error
    }
  }

  /**
   * Claude has no embeddings API; the hub searches memories by their text.
   */
  async generateEmbeddings(_text: string): Promise<number[]> {
    throw new Error('Embeddings not directly supported by Claude API')
  }
}
