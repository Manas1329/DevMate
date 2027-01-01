export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ChatRequest { model: string; messages: ChatMessage[]; numCtx: number; maxTokens: number; format?: object }
export interface ChatStats { promptTokens?: number; outputTokens?: number; tokensPerSecond?: number; doneReason?: string }
export type ChatChunk = { type: 'text'; text: string } | { type: 'done'; stats: ChatStats };

export interface LLMProvider {
  /** Names of models that run on this machine. */
  listModels(signal: AbortSignal): Promise<string[]>;
  chat(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk>;
}
