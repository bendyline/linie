import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/** What Linie asks a model in Gezel. */
export interface FakeQuestion {
  model: string;
  messages: { role: string; content: string }[];
  response_format?: { type: string };
}

const model = (id: string, name: string, facts: object) => ({
  ...{ id, object: 'model', created: 0, owned_by: id.split(':')[0], name },
  ...{ availability: 'available', preparation: 'none', ...facts },
});
const can = (structuredOutput: boolean) => ({
  capabilities: { text: true, tools: true, images: false, foregroundOnly: false, structuredOutput },
});

/** A model on this computer that Gezel can run with an app's tools, so Linie leaves it to Gezel. */
export const runsTurns = model('llama-cpp:own', 'Own', {
  ...{ runs_on: 'this-computer', locality: 'on-device', ...can(true) },
  tool_loop: { supported: true, transcript: 'wire', max_tools: 32, reliability: 'verified' },
});

/**
 * The part of the Gezel app that Linie connects to, for tests: a home folder that says where it
 * listens, a person who approves apps with a code, and models that answer.
 */
export class FakeGezel {
  readonly code = '4821';
  /** `null` while the person has not decided yet. */
  approves: boolean | null = true;
  readonly permissions = new Set<string>();
  readonly questions: FakeQuestion[] = [];
  /** How often an app asked for permission. */
  requests = 0;
  answer: (question: FakeQuestion) => string = () => 'Yes.';
  models: object[] = [
    model('openai:gpt-9', 'GPT 9', { runs_on: 'cloud', company: 'OpenAI', ...can(true) }),
    model('copilot:auto', 'Auto', { runs_on: 'cloud', company: 'GitHub', ...can(false) }),
    model('ollama:tiny', 'Tiny', {
      ...{ runs_on: 'this-computer', locality: 'on-device' },
      ...can(true),
    }),
  ];
  readonly #home: string;
  #server: Server | null = null;

  constructor(home: string) {
    this.#home = home;
  }

  async open(): Promise<void> {
    const server = createServer((request, response) => {
      this.#handle(request, response).catch((error: Error) => {
        response.writeHead(500).end(error.message);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    this.#server = server;
    mkdirSync(join(this.#home, 'runtime'), { recursive: true });
    writeFileSync(join(this.#home, 'config.json'), '{}');
    const { port } = server.address() as AddressInfo;
    writeFileSync(join(this.#home, 'runtime', 'port'), String(port));
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    rmSync(join(this.#home, 'runtime'), { recursive: true, force: true });
    if (!server) return;
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = text ? JSON.parse(text) : null;
    const path = (request.url ?? '').split('?')[0] ?? '';
    const reply = (value: unknown, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (path === '/api/health') {
      return reply({ ok: true, version: '9.8.7', apiCompat: { floor: 1, current: 1 } });
    }
    if (path === '/v1/apps/register') {
      this.requests += 1;
      const asked = { verificationRequired: true, verificationCode: this.code };
      return reply({ grantRequestId: 'g1', status: 'pending', ...asked });
    }
    if (path === '/v1/apps/grant/g1') {
      if (this.approves === null) await new Promise((resolve) => setTimeout(resolve, 50));
      if (this.approves === null) return reply({ status: 'pending' });
      if (!this.approves) return reply({ status: 'denied' });
      const token = `permission-${this.requests}`;
      this.permissions.add(token);
      return reply({ status: 'approved', token });
    }
    const token = (request.headers.authorization ?? '').replace('Bearer ', '');
    if (!this.permissions.has(token)) return reply({ error: 'unauthorized' }, 401);
    if (path === '/v1/apps/linie/token' && request.method === 'DELETE') {
      this.permissions.delete(token);
      return reply({ ok: true });
    }
    if (path === '/v1/models') return reply({ object: 'list', data: this.models });
    if (path !== '/v1/chat/completions') return reply({ error: 'not found' }, 404);
    this.questions.push(body);
    const message = { role: 'assistant', content: this.answer(body) };
    return reply({
      ...{ id: 'c1', object: 'chat.completion', created: 0, model: body.model },
      choices: [{ index: 0, message, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
  }
}
