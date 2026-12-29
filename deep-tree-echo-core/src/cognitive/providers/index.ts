/**
 * LLM Providers Index
 *
 * Central export for all LLM provider implementations.
 * Import this module to register all available providers.
 */

// Export base types and utilities
export {
  LLMProvider,
  type ChatMessage,
  type MessageRole,
  type CompletionConfig,
  type CompletionResponse,
  type StreamChunk,
  type ProviderHealth,
  registerProvider,
  createProvider,
  getRegisteredProviders,
  providerRegistry,
} from './LLMProvider.js';

// Import providers to register them
import './OpenAIProvider.js';
import './AnthropicProvider.js';

// Export provider classes for direct use
export { OpenAIProvider } from './OpenAIProvider.js';
export { AnthropicProvider } from './AnthropicProvider.js';
export {
  DEFAULT_ANTHROPIC_MODEL,
  ModelRefusalError,
  anthropicHeaders,
  anthropicMaxTokens,
  anthropicText,
  type AnthropicMessage,
} from './anthropic-wire.js';
export { MODEL_RETRIES, MODEL_TIMEOUT_MS, modelFetch } from './model-fetch.js';
