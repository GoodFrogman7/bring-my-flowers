import http from 'http';
import { AddressInfo } from 'net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalOllama } from '../src/llm/localOllama';

const servers: http.Server[] = [];
async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  })));
});

describe('local Ollama transport', () => {
  it('accepts loopback origins and downloaded model names', () => {
    for (const url of ['http://127.0.0.2:11434', 'http://localhost:11434/', 'http://[::1]:11434']) {
      expect(new LocalOllama(url, 'llama3.2:3b').model).toBe('llama3.2:3b');
    }
    for (const url of ['https://ollama.com', 'http://localhost.example', 'http://localhost@outside.test',
      'http://user@localhost', 'file:///tmp/model', 'http://127.0.0.1/proxy', 'http://[::2]']) {
      expect(() => new LocalOllama(url, 'llama3.2:3b')).toThrow(/loopback|local/);
    }
    expect(() => new LocalOllama('http://localhost', 'gpt-oss:20b-cloud')).toThrow(/local/);
  });

  it('sends the question only after checking local weights, even if a tag later changes', async () => {
    const wire: { route: string; body: any }[] = [];
    let remote = false;
    const url = await serve(async (req, res) => {
      let text = '';
      for await (const chunk of req) text += chunk;
      wire.push({ route: req.url!, body: JSON.parse(text) });
      res.end(JSON.stringify(req.url === '/api/show'
        ? { details: { format: 'gguf' }, ...(remote ? { remote_model: 'other' } : {}) }
        : { done: true, message: { content: '{"action":"clarify","calls":[]}' } }));
    });
    vi.stubEnv('OLLAMA_NUM_GPU', '0');
    vi.stubEnv('OLLAMA_KEEP_ALIVE', '-1');
    const client = new LocalOllama(url, 'local-alias');
    const schema = { type: 'object' };
    const question = 'What is the balance on my private ledger?';
    expect(await client.plan('tools', question, schema)).toEqual({ action: 'clarify', calls: [] });
    expect(wire[0]).toEqual({ route: '/api/show', body: { model: 'local-alias' } });
    expect(wire[1].body).toMatchObject({
      model: 'local-alias', stream: false, format: schema, keep_alive: -1,
      options: { temperature: 0, num_gpu: 0 }, messages: [{ content: 'tools' }, { content: question }]
    });
    remote = true;
    await expect(client.plan('tools', 'second question', schema)).rejects.toMatchObject({ kind: 'configuration' });
    expect(wire.map(x => x.route)).toEqual(['/api/show', '/api/chat', '/api/show']);
  });

  it('rejects redirects before forwarding a prompt', async () => {
    const next = vi.fn((_req: http.IncomingMessage, res: http.ServerResponse) => res.end('{}'));
    const redirectTo = await serve(next);
    const url = await serve((req, res) => {
      if (req.url === '/api/show') res.end('{"details":{"format":"gguf"}}');
      else { res.writeHead(307, { Location: redirectTo }); res.end(); }
    });
    await expect(new LocalOllama(url, 'm').plan('tools', 'private', {})).rejects.toMatchObject({ kind: 'unavailable' });
    expect(next).toHaveBeenCalledTimes(0);
  });

  it('bounds concurrent inference, aborts a stalled response body, and releases the slot', async () => {
    let waiting = true;
    const url = await serve((req, res) => {
      if (req.url === '/api/show') res.end('{"details":{"format":"gguf"}}');
      else if (waiting) res.write('{"done":');
      else res.end('{"done":true,"message":{"content":"{}"}}');
    });
    const client = new LocalOllama(url, 'm', 150);
    const stalled = client.plan('tools', 'private', {});
    await expect(client.plan('tools', 'second', {})).rejects.toMatchObject({ kind: 'busy' });
    await expect(stalled).rejects.toThrow(/timed out/);
    waiting = false;
    expect(await client.plan('tools', 'try again', {})).toEqual({});
  });

  it('rejects model text and incomplete generation', async () => {
    const url = await serve((req, res) => res.end(req.url === '/api/show'
      ? '{"details":{"format":"gguf"}}'
      : '{"done":true,"done_reason":"length","message":{"content":"{}"}}'));
    await expect(new LocalOllama(url, 'm').plan('tools', 'question', {})).rejects.toMatchObject({ kind: 'invalid' });
  });
});
