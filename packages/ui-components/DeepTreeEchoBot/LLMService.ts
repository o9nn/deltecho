import { LLMService as CoreLLMService } from 'deep-tree-echo-core/dist/cognitive/LLMService.js';

export {
  CognitiveFunctionType,
  type CognitiveFunction,
  type ContentEvaluation,
  type LLMServiceConfig,
  type ParallelCognitiveResult,
} from 'deep-tree-echo-core/dist/cognitive/LLMService.js';

/**
 * The one language model service of the app. All of its behaviour is in
 * deep-tree-echo-core.
 */
export class LLMService extends CoreLLMService {
  private static instance: LLMService | undefined;

  private constructor() {
    super();
  }

  public static getInstance(): LLMService {
    LLMService.instance ??= new LLMService();
    return LLMService.instance;
  }
}
