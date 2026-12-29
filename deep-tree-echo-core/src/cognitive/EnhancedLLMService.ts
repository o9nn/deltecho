/**
 * Enhanced LLM Service with real API integration
 *
 * Supports multiple LLM providers:
 * - OpenAI (GPT-4, GPT-3.5)
 * - Anthropic (Claude)
 * - OpenRouter (unified access)
 * - Local models via Ollama
 */

import { modelFetch } from './providers/model-fetch.js';
import {
  AnthropicMessage,
  anthropicHeaders,
  anthropicMaxTokens,
  anthropicText,
} from './providers/anthropic-wire.js';

export interface LLMConfig {
  provider: 'openai' | 'anthropic' | 'openrouter' | 'ollama';
  apiKey?: string;
  baseURL?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  streaming?: boolean;
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  model: string;
  finishReason?: string;
}

const PROVIDER_NAMES: Record<LLMConfig['provider'], string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
};

/**
 * One event of a streamed reply, in any of the supported providers' formats
 */
interface StreamEvent {
  choices?: Array<{ delta?: { content?: string } }>;
  delta?: { type?: string; text?: string };
  message?: { content?: unknown };
  error?: { message?: string } | string;
}

function streamedText(event: StreamEvent): string {
  if (event.error) {
    const { error } = event;
    throw new Error(`Stream failed: ${typeof error === 'string' ? error : error.message}`);
  }
  if (event.choices) return event.choices[0]?.delta?.content ?? '';
  if (event.delta) return event.delta.text ?? '';
  // Anthropic's message_start also has a `message`, whose content is an array
  return typeof event.message?.content === 'string' ? event.message.content : '';
}

async function* readLines(response: Response): AsyncGenerator<string> {
  if (!response.body) throw new Error('Response has no body to stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : lines.pop()!;
      yield* lines.filter(Boolean);
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * Enhanced LLM Service with multiple provider support
 */
export class EnhancedLLMService {
  private config: LLMConfig;

  constructor(config: LLMConfig) {
    this.config = {
      temperature: 0.7,
      maxTokens: 2000,
      streaming: false,
      ...config,
    };
  }

  /**
   * Build the HTTP request for the configured provider
   */
  private buildRequest(
    messages: LLMMessage[],
    stream: boolean
  ): { url: string; init: RequestInit } {
    const { provider, apiKey, baseURL, model, temperature, maxTokens } = this.config;

    const post = (url: string, headers: Record<string, string>, body: object) => ({
      url,
      init: { method: 'POST', headers, body: JSON.stringify(body) },
    });
    const openAICompatible = (url: string, headers: Record<string, string> = {}) =>
      post(
        url,
        { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, ...headers },
        { model, messages, temperature, max_tokens: maxTokens, ...(stream && { stream }) }
      );

    if (provider !== 'ollama' && !apiKey) {
      throw new Error(`${PROVIDER_NAMES[provider] ?? provider} API key is required`);
    }

    switch (provider) {
      case 'openai':
        return openAICompatible(baseURL || 'https://api.openai.com/v1/chat/completions');
      case 'openrouter':
        return openAICompatible(baseURL || 'https://openrouter.ai/api/v1/chat/completions', {
          'HTTP-Referer': 'https://deltecho.ai',
          'X-Title': 'Deltecho',
        });
      case 'anthropic':
        return post(baseURL || 'https://api.anthropic.com/v1/messages', anthropicHeaders(apiKey!), {
          model,
          max_tokens: anthropicMaxTokens(maxTokens ?? 2000),
          system: messages.find((m) => m.role === 'system')?.content,
          messages: messages.filter((m) => m.role !== 'system'),
          ...(stream && { stream }),
        });
      case 'ollama':
        return post(
          `${baseURL || 'http://localhost:11434'}/api/chat`,
          { 'Content-Type': 'application/json' },
          { model, messages, stream, options: { temperature, num_predict: maxTokens } }
        );
      default:
        throw new Error(`Unsupported provider: ${provider}`);
    }
  }

  private async send(messages: LLMMessage[], stream: boolean): Promise<Response> {
    const { url, init } = this.buildRequest(messages, stream);
    const response = await modelFetch(url, init, stream ? { timeoutMs: 0 } : {});
    if (!response.ok) {
      const error = await response.text();
      throw new Error(`${PROVIDER_NAMES[this.config.provider]} API error: ${error}`);
    }
    return response;
  }

  /**
   * Generate a completion from the LLM
   */
  async complete(messages: LLMMessage[]): Promise<LLMResponse> {
    const response = await this.send(messages, false);

    if (this.config.provider === 'anthropic') {
      const data = (await response.json()) as AnthropicMessage & { model: string };
      const promptTokens = data.usage?.input_tokens ?? 0;
      const completionTokens = data.usage?.output_tokens ?? 0;
      return {
        content: anthropicText(data),
        usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
        model: data.model,
        finishReason: data.stop_reason ?? undefined,
      };
    }

    if (this.config.provider === 'ollama') {
      const data = (await response.json()) as { message: { content: string } };
      return { content: data.message.content, model: this.config.model, finishReason: 'stop' };
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string }; finish_reason: string }>;
      usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      model: string;
    };
    return {
      content: data.choices[0].message.content,
      usage: data.usage && {
        promptTokens: data.usage.prompt_tokens,
        completionTokens: data.usage.completion_tokens,
        totalTokens: data.usage.total_tokens,
      },
      model: data.model,
      finishReason: data.choices[0].finish_reason,
    };
  }

  /**
   * Yield the reply piece by piece as the provider produces it. With streaming
   * turned off in the configuration the whole reply arrives as one piece.
   */
  async *completeStream(messages: LLMMessage[]): AsyncGenerator<string> {
    if (!this.config.streaming) {
      yield (await this.complete(messages)).content;
      return;
    }

    const response = await this.send(messages, true);
    for await (const line of readLines(response)) {
      // Ollama sends one JSON object per line, the others server-sent events
      const json = this.config.provider === 'ollama' ? line : line.match(/^data:\s*(\{.*)$/)?.[1];
      if (!json) continue;
      const text = streamedText(JSON.parse(json));
      if (text) yield text;
    }
  }

  /**
   * Estimate token count (approximate)
   */
  estimateTokens(text: string): number {
    // Rough estimation: ~4 characters per token
    return Math.ceil(text.length / 4);
  }

  /**
   * Update configuration
   */
  updateConfig(config: Partial<LLMConfig>): void {
    this.config = { ...this.config, ...config };
  }
}
