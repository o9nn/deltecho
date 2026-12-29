export {
  LLMService,
  type LLMServiceConfig,
  type CognitiveFunction,
  CognitiveFunctionType,
  type ParallelCognitiveResult,
} from './LLMService.js';

export {
  UnifiedLLMService,
  unifiedLLMService,
  type CognitiveFunctionConfig,
} from './UnifiedLLMService.js';

export {
  DEFAULT_ANTHROPIC_MODEL,
  ModelRefusalError,
  anthropicHeaders,
  anthropicMaxTokens,
  anthropicText,
  type AnthropicMessage,
} from './providers/anthropic-wire.js';
export { MODEL_RETRIES, MODEL_TIMEOUT_MS, modelFetch } from './providers/model-fetch.js';

export {
  EnhancedLLMService,
  type LLMConfig,
  type LLMMessage,
  type LLMResponse,
} from './EnhancedLLMService.js';

export {
  ESNAutognosisReservoir,
  esnReservoir,
  type ReservoirConfig,
  type ReservoirState,
  type AutognosisReport,
  type TrainingSample,
} from './ESNAutognosisReservoir.js';
