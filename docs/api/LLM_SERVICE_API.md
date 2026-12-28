# LLM Service API Reference

How the packages of this repository talk to language models. The `examples/` directory has programs that use it.

- [UnifiedLLMService](#unifiedllmservice)
- [Cognitive functions](#cognitive-functions)
- [Models](#models)
- [LLMIntegration](#llmintegration)
- [Errors](#errors)

---

## UnifiedLLMService

Asks a language model in the voice of one cognitive function, or of several at once. Each function can have a provider and a model of its own; functions without one use that of `GENERAL`.

```typescript
import { UnifiedLLMService, CognitiveFunctionType } from 'deep-tree-echo-core';

const service = new UnifiedLLMService();
service.configure(CognitiveFunctionType.GENERAL, {
  provider: 'anthropic',
  apiKey: process.env.ANTHROPIC_API_KEY!,
  model: 'claude-opus-5-6',
});

const { content } = await service.generate(
  CognitiveFunctionType.COGNITIVE_CORE,
  'What are the pros and cons of remote work?'
);
```

There is nothing to initialize or shut down.

### configure()

```typescript
configure(func: CognitiveFunctionType, config: CognitiveFunctionConfig): void

interface CognitiveFunctionConfig {
  provider: string; // 'openai', 'openai-compatible', 'anthropic' or 'claude'
  apiKey: string;
  baseUrl?: string; // e.g. 'http://localhost:11434/v1'
  model: string;
  temperature?: number; // default 0.7; not sent to Claude, which accepts none
  maxTokens?: number; // length of the answer, default 1000
  systemPrompt?: string; // replaces the built-in one of this function
}
```

Throws when the provider is unknown.

### generate()

```typescript
generate(
  func: CognitiveFunctionType,
  userMessage: string,
  context?: ChatMessage[] // earlier messages: { role, content }
): Promise<CompletionResponse>

interface CompletionResponse {
  content: string;
  finishReason: 'stop' | 'length' | 'content_filter' | 'error';
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  model: string;
  provider: string;
}
```

### generateStream()

Like `generate()`, and calls `onChunk` with each piece of the answer as it arrives.

```typescript
generateStream(
  func: CognitiveFunctionType,
  userMessage: string,
  onChunk: (chunk: { content: string; isComplete: boolean }) => void,
  context?: ChatMessage[]
): Promise<CompletionResponse>
```

### generateParallel()

Asks several functions at the same time, by default the three cores of the triadic architecture.

```typescript
generateParallel(
  userMessage: string,
  functions?: CognitiveFunctionType[],
  context?: ChatMessage[]
): Promise<ParallelCognitiveResult>
```

`responses` maps each function that answered to its response. Functions that are not configured, or that failed, are missing from it. `integratedResponse` is the answer of the Relevance Core when there is one.

This method only asks functions that were configured themselves. If none of them was, `GENERAL` answers alone.

### getHealthStatus()

```typescript
getHealthStatus(): Promise<
  Map<CognitiveFunctionType, { provider: string; isHealthy: boolean; latencyMs: number }>
>
```

### Others

- `isConfigured(func)`: whether the function has a provider and a key
- `getConfiguredFunctions()`: the functions for which that is true
- `getAvailableProviders()`: the names that `configure()` accepts
- `evaluateContent(text)`: how sensitive a text is

---

## Cognitive functions

| `CognitiveFunctionType` | Purpose                       |
| ----------------------- | ----------------------------- |
| `COGNITIVE_CORE`        | Logical reasoning, planning   |
| `AFFECTIVE_CORE`        | Emotional understanding       |
| `RELEVANCE_CORE`        | Integration and salience      |
| `SEMANTIC_MEMORY`       | Factual knowledge             |
| `EPISODIC_MEMORY`       | Past experiences              |
| `PROCEDURAL_MEMORY`     | How to do things              |
| `CONTENT_EVALUATION`    | Sensitivity of content        |
| `GENERAL`               | Everything else, the fallback |

---

## Models

Claude: `claude-opus-5-6` (the default elsewhere in this repository), `claude-sonnet-5-6` (half the price) and `claude-haiku-5-5` (fastest and cheapest). For OpenAI and compatible servers, any chat model.

---

## LLMIntegration

Integration layer for UI components, providing backward compatibility with the original LLMService.

### Import

```typescript
import { LLMIntegration, CognitiveFunctionType } from '@deltecho/ui-components';
```

### Methods

#### getInstance()

Get the singleton instance.

```typescript
static getInstance(): LLMIntegration
```

#### initializeFromEnvironment()

Initialize from environment variables.

```typescript
initializeFromEnvironment(): void
```

#### initializeFromConfig()

Initialize from LLMServiceConfig (backward compatibility).

```typescript
initializeFromConfig(config: LLMServiceConfig): void
```

#### isReady()

Check if integration is ready for use.

```typescript
isReady(): boolean
```

#### generate()

Generate a response.

```typescript
async generate(
  prompt: string,
  functionType?: CognitiveFunctionType,
  providerName?: string
): Promise<LLMResponse>
```

#### generateTriadic()

Generate triadic response.

```typescript
async generateTriadic(prompt: string): Promise<TriadicResponse>
```

---

## Errors

The methods reject when the service answers with an error; the message contains the HTTP status.

| Status | Meaning                | What to do                  |
| ------ | ---------------------- | --------------------------- |
| 401    | The key is not valid   | Check the API key           |
| 404    | No such model          | Check the name of the model |
| 429    | Too many requests      | Wait and try again          |
| 5xx    | Trouble at the service | Try again later             |

When Claude declines to answer, they reject with a `ModelRefusalError`.
