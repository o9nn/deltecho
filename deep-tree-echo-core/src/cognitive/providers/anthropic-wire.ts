/**
 * Anthropic Messages API wire format
 *
 * The one place that knows what a Messages request may contain and how to read
 * the reply, shared by every caller in this package that talks to Claude over
 * fetch. Two properties of current models drive it:
 *
 * - They reject sampling parameters (temperature, top_p, top_k), so none are sent.
 * - They think before answering. The reply can open with `thinking` blocks, and
 *   thinking is paid for out of `max_tokens`.
 */

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-6';

/** Cheapest current model, used where only reachability matters. */
export const ANTHROPIC_HEALTH_CHECK_MODEL = 'claude-haiku-5-5';

/** Tokens reserved for thinking on top of the answer length a caller asks for. */
export const ANTHROPIC_THINKING_HEADROOM = 8192;

export interface AnthropicMessage {
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: string | null;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export function anthropicHeaders(apiKey: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    // The desktop apps call from a browser window, where the API answers
    // cross-origin requests only when they opt in with this header.
    ...('window' in globalThis && { 'anthropic-dangerous-direct-browser-access': 'true' }),
  };
}

/** Convert a desired answer length into a `max_tokens` value. */
export function anthropicMaxTokens(answerTokens: number): number {
  return answerTokens + ANTHROPIC_THINKING_HEADROOM;
}

/**
 * Join the text blocks of a reply.
 *
 * @throws when the model declined to answer, so callers cannot mistake a refusal
 *         for an empty reply
 */
export function anthropicText(message: AnthropicMessage): string {
  if (message.stop_reason === 'refusal') {
    throw new ModelRefusalError();
  }
  return (message.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('');
}

export class ModelRefusalError extends Error {
  constructor() {
    super('The model declined to answer this request');
    this.name = 'ModelRefusalError';
  }
}
