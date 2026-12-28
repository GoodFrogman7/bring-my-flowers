import fetch from 'node-fetch';
import logger from '../utils/logger';

/**
 * Cloud LLM providers for the owner Q&A layer. They only ever receive read-only
 * query tools; parsing and schedule changes stay deterministic (see
 * src/business/groupUpdates.ts).
 */

/** A tool the model may call. `parameters` is a JSON Schema object. */
export interface ChatTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface ChatResult {
  text: string;
  toolCalls: ToolCall[];
}

export interface LLMProvider {
  readonly name: string;
  /** One model turn. The caller runs the tool loop. */
  chat(system: string, messages: ChatMessage[], tools: ChatTool[]): Promise<ChatResult>;
}

const REQUEST_TIMEOUT_MS = 45000;

async function postJson<T>(url: string, headers: Record<string, string>, body: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`${url} → HTTP ${response.status}: ${detail.slice(0, 300)}`);
    }
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

interface AnthropicContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

class AnthropicProvider implements LLMProvider {
  readonly name = 'anthropic';

  constructor(
    private readonly apiKey: string,
    private readonly model = 'claude-sonnet-4-5',
    private readonly baseUrl = 'https://api.anthropic.com'
  ) {}

  async chat(system: string, messages: ChatMessage[], tools: ChatTool[]): Promise<ChatResult> {
    const apiMessages = messages.map(message => {
      if (message.role === 'tool') {
        return {
          role: 'user' as const,
          content: [{ type: 'tool_result', tool_use_id: message.toolCallId, content: message.content }]
        };
      }
      if (message.role === 'assistant' && message.toolCalls?.length) {
        const blocks: AnthropicContentBlock[] = [];
        if (message.content) blocks.push({ type: 'text', text: message.content });
        for (const call of message.toolCalls) {
          blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
        }
        return { role: 'assistant' as const, content: blocks };
      }
      return { role: message.role, content: message.content };
    });

    const data = await postJson<{ content?: AnthropicContentBlock[] }>(`${this.baseUrl}/v1/messages`, {
      'x-api-key': this.apiKey,
      'anthropic-version': '2023-06-01'
    }, {
      model: this.model,
      max_tokens: 1024,
      system,
      messages: apiMessages,
      ...(tools.length > 0
        ? { tools: tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) }
        : {})
    });

    const result: ChatResult = { text: '', toolCalls: [] };
    for (const block of data.content ?? []) {
      if (block.type === 'text' && block.text) result.text += block.text;
      if (block.type === 'tool_use' && block.id && block.name) {
        result.toolCalls.push({ id: block.id, name: block.name, input: block.input ?? {} });
      }
    }
    return result;
  }
}

interface OpenAIToolCall {
  id: string;
  function: { name: string; arguments: string };
}

class OpenAIProvider implements LLMProvider {
  readonly name = 'openai';

  constructor(
    private readonly apiKey: string,
    private readonly model = 'gpt-4o-mini',
    private readonly baseUrl = 'https://api.openai.com'
  ) {}

  async chat(system: string, messages: ChatMessage[], tools: ChatTool[]): Promise<ChatResult> {
    const apiMessages: Array<Record<string, unknown>> = [{ role: 'system', content: system }];
    for (const message of messages) {
      if (message.role === 'tool') {
        apiMessages.push({ role: 'tool', tool_call_id: message.toolCallId, content: message.content });
      } else if (message.role === 'assistant' && message.toolCalls?.length) {
        apiMessages.push({
          role: 'assistant',
          content: message.content || null,
          tool_calls: message.toolCalls.map(call => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.input) }
          }))
        });
      } else {
        apiMessages.push({ role: message.role, content: message.content });
      }
    }

    const data = await postJson<{
      choices?: Array<{ message: { content: string | null; tool_calls?: OpenAIToolCall[] } }>;
    }>(`${this.baseUrl}/v1/chat/completions`, {
      Authorization: `Bearer ${this.apiKey}`
    }, {
      model: this.model,
      messages: apiMessages,
      ...(tools.length > 0
        ? {
          tools: tools.map(tool => ({
            type: 'function',
            function: { name: tool.name, description: tool.description, parameters: tool.parameters }
          }))
        }
        : {})
    });

    const choice = data.choices?.[0]?.message;
    const toolCalls = (choice?.tool_calls ?? []).map(call => ({
      id: call.id,
      name: call.function.name,
      input: parseToolArguments(call.function.arguments)
    }));
    return { text: choice?.content ?? '', toolCalls };
  }
}

function parseToolArguments(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    logger.warn({ arguments: raw }, 'OpenAI tool arguments were not valid JSON');
    return {};
  }
}

/**
 * Build the configured cloud provider from the environment, or null when none
 * is configured. Callers then stay on the local Ollama/deterministic chain.
 *
 *   LLM_PROVIDER=anthropic + ANTHROPIC_API_KEY [+ ANTHROPIC_MODEL]
 *   LLM_PROVIDER=openai    + OPENAI_API_KEY    [+ OPENAI_MODEL]
 */
export function createCloudProvider(env: NodeJS.ProcessEnv = process.env): LLMProvider | null {
  const which = (env.LLM_PROVIDER || '').toLowerCase();
  if (which === 'anthropic') {
    if (!env.ANTHROPIC_API_KEY) {
      logger.warn('LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is missing — cloud Q&A disabled');
      return null;
    }
    return new AnthropicProvider(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL || undefined);
  }
  if (which === 'openai') {
    if (!env.OPENAI_API_KEY) {
      logger.warn('LLM_PROVIDER=openai but OPENAI_API_KEY is missing — cloud Q&A disabled');
      return null;
    }
    return new OpenAIProvider(env.OPENAI_API_KEY, env.OPENAI_MODEL || undefined);
  }
  return null;
}
