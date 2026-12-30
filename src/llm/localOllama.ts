import { isIP } from 'net';
import { Agent as HttpsAgent } from 'https';
import fetch from 'node-fetch';

type Failure = 'configuration' | 'unavailable' | 'busy' | 'invalid';

export class LocalOllamaError extends Error {
  constructor(readonly kind: Failure, message: string) {
    super(message);
    this.name = 'LocalOllamaError';
  }
}

function loopbackEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new LocalOllamaError('configuration', 'Set OLLAMA_ENDPOINT to a local HTTP origin.');
  }
  const host = url.hostname;
  const loopback = host === 'localhost' || host === '[::1]' || (isIP(host) === 4 && host.startsWith('127.'));
  if (!loopback || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new LocalOllamaError('configuration', 'Local Q&A requires a loopback Ollama origin.');
  }
  return url;
}

interface ModelInfo {
  details?: { format?: string };
  remote_model?: string;
  remote_host?: string;
}

interface OllamaChat {
  done?: boolean;
  done_reason?: string;
  message?: { content?: string };
}

/** A single schema-constrained inference on the owner's machine. */
export class LocalOllama {
  private readonly origin: string;
  private readonly tlsAgent?: HttpsAgent;
  private running = false;

  constructor(endpoint: string, readonly model: string, private readonly timeoutMs = 90000) {
    const url = loopbackEndpoint(endpoint);
    if (url.hostname === 'localhost') {
      // Pin the socket to loopback while retaining the certificate's DNS name.
      if (url.protocol === 'https:') this.tlsAgent = new HttpsAgent({ servername: 'localhost' });
      url.hostname = '127.0.0.1';
    }
    this.origin = url.origin;
    if (!/^[a-z\d][a-z\d._:/-]{0,199}$/i.test(model) || /(?:^|[-:/])cloud(?:$|[-:/])/i.test(model)) {
      throw new LocalOllamaError('configuration', 'Choose a downloaded local Ollama model.');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 300000) {
      throw new LocalOllamaError('configuration', 'Choose an Ollama timeout between 1 and 300000 ms.');
    }
  }

  private async post<T>(route: string, body: unknown, signal: AbortSignal, maxBytes: number): Promise<T> {
    const response = await fetch(this.origin + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      agent: this.tlsAgent,
      redirect: 'error',
      size: maxBytes,
      signal
    });
    if (!response.ok) throw new LocalOllamaError('unavailable', `Ollama returned HTTP ${response.status}.`);
    return await response.json() as T;
  }

  async plan(system: string, prompt: string, schema: Record<string, unknown>, shortClassification = false): Promise<unknown> {
    if (system.length + prompt.length > 16384 || JSON.stringify(schema).length > 24576) {
      throw new LocalOllamaError('invalid', 'The local planning request is too large.');
    }
    if (this.running) throw new LocalOllamaError('busy', 'Ollama is answering another question.');
    this.running = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // Local Ollama can proxy a remote model under an arbitrary local alias.
      // Recheck the tag on each turn, before sending even the user's question.
      const info = await this.post<ModelInfo>('/api/show', { model: this.model }, controller.signal, 2 * 1024 * 1024);
      if (!info?.details?.format || info.remote_model || info.remote_host) {
        throw new LocalOllamaError('configuration', 'This model has no verified local weights.');
      }
      const gpu = process.env.OLLAMA_NUM_GPU?.trim();
      const keepAlive = process.env.OLLAMA_KEEP_ALIVE?.trim();
      const result = await this.post<OllamaChat>('/api/chat', {
        model: this.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        stream: false,
        think: false,
        format: schema,
        options: {
          temperature: 0, num_predict: shortClassification ? 64 : 384, num_ctx: shortClassification ? 1024 : 4096,
          ...(gpu && /^\d+$/.test(gpu) ? { num_gpu: Number(gpu) } : {})
        },
        ...(keepAlive ? { keep_alive: /^-?\d+$/.test(keepAlive) ? Number(keepAlive) : keepAlive } : {})
      }, controller.signal, 32 * 1024);
      if (!result?.done || result.done_reason === 'length' || typeof result.message?.content !== 'string' ||
          result.message.content.length > 4096) {
        throw new LocalOllamaError('invalid', 'Ollama returned an incomplete plan.');
      }
      try {
        return JSON.parse(result.message.content);
      } catch {
        throw new LocalOllamaError('invalid', 'Ollama returned an invalid plan.');
      }
    } catch (error) {
      if (error instanceof LocalOllamaError) throw error;
      throw new LocalOllamaError('unavailable', controller.signal.aborted
        ? 'The local Ollama request timed out.' : 'Could not read a response from local Ollama.');
    } finally {
      clearTimeout(timer);
      this.running = false;
    }
  }
}
