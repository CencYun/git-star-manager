import type {
  AiProtocol,
  AiTextMessage,
  AiTextProvider,
} from '../application/ai-chat-types';
import { ApplicationError } from '../application/validation';

export type AiFetch = (
  endpoint: string,
  init: RequestInit,
) => Promise<Response>;
type JsonObject = Record<string, unknown>;
type EmitText = Parameters<AiTextProvider>[4];
type ApplyStreamEvent = (data: string) => Promise<boolean>;

const scope =
  'You are the Star Manager text assistant. Help users understand and organize open-source projects and plan their Star library. You can only give text advice. You cannot read the user’s library, access pages, run code, or perform actions on their behalf.';
const maxBodyLength = 2_000_000;

function object(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new ApplicationError('invalid-response');
  return value as JsonObject;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ApplicationError('invalid-response');
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new ApplicationError('invalid-response');
  return value;
}

function parse(payload: string) {
  try {
    return object(JSON.parse(payload));
  } catch {
    throw new ApplicationError('invalid-response');
  }
}

function chatFinish(reason: unknown) {
  if (reason === 'stop') return;
  if (reason === 'length' || reason === 'content_filter')
    throw new ApplicationError('ai-incomplete');
  if (reason === 'tool_calls' || reason === 'function_call')
    throw new ApplicationError('ai-capability');
  throw new ApplicationError('invalid-response');
}

function messagesFinish(reason: unknown) {
  if (
    reason === 'end_turn' ||
    reason === 'stop_sequence' ||
    reason === 'refusal'
  )
    return;
  if (reason === 'max_tokens' || reason === 'model_context_window_exceeded')
    throw new ApplicationError('ai-incomplete');
  if (reason === 'pause_turn' || reason === 'tool_use')
    throw new ApplicationError('ai-capability');
  throw new ApplicationError('invalid-response');
}

function responseText(value: JsonObject) {
  return array(value.output)
    .map(object)
    .filter((item) => item.type === 'message' && item.role === 'assistant')
    .flatMap((item) => array(item.content).map(object))
    .flatMap((item) => {
      if (item.type === 'output_text') return [text(item.text)];
      if (item.type === 'refusal') return [text(item.refusal)];
      return [];
    })
    .join('');
}

function responseFinish(value: JsonObject) {
  if (value.status === 'completed') return;
  if (value.status === 'incomplete')
    throw new ApplicationError('ai-incomplete');
  if (value.status === 'failed' || value.status === 'cancelled')
    throw new ApplicationError('ai-provider');
  throw new ApplicationError('invalid-response');
}

function providerError(error: unknown) {
  const value = object(error);
  switch (value.code ?? value.type) {
    case 'authentication_error':
    case 'invalid_api_key':
    case 'permission_error':
      return new ApplicationError('unauthorized');
    case 'rate_limit_exceeded':
    case 'rate_limit_error':
    case 'overloaded_error':
    case 'insufficient_quota':
      return new ApplicationError('rate-limited');
    case 'invalid_request_error':
    case 'unsupported_parameter':
    case 'not_found_error':
      return new ApplicationError('ai-capability');
    default:
      return new ApplicationError('ai-provider');
  }
}

function chatEvents(emit: EmitText): ApplyStreamEvent {
  let finish: unknown;
  return async (data) => {
    if (data === '[DONE]') {
      if (finish == null) throw new ApplicationError('ai-stream-truncated');
      chatFinish(finish);
      return true;
    }
    const value = parse(data);
    if (value.error) throw providerError(value.error);
    const choice = array(value.choices)
      .map(object)
      .find(({ index }) => index === 0 || index === undefined);
    if (choice) {
      const delta = object(choice.delta);
      if (typeof delta.content === 'string') await emit(delta.content);
      if (typeof delta.refusal === 'string') await emit(delta.refusal);
      finish = choice.finish_reason ?? finish;
    }
    return false;
  };
}

function responseEvents(emit: EmitText): ApplyStreamEvent {
  return async (data) => {
    const value = parse(data);
    switch (value.type) {
      case 'response.output_text.delta':
      case 'response.refusal.delta':
        await emit(text(value.delta));
        break;
      case 'response.completed':
      case 'response.incomplete': {
        const response = object(value.response);
        const content = responseText(response);
        if (content) await emit(content, 'replace');
        if (value.type === 'response.incomplete')
          throw new ApplicationError('ai-incomplete');
        responseFinish(response);
        return true;
      }
      case 'response.failed':
        throw providerError(object(value.response).error ?? {});
      case 'error':
        throw providerError(value);
    }
    return false;
  };
}

function messagesEvents(emit: EmitText): ApplyStreamEvent {
  let finish: unknown;
  return async (data) => {
    const value = parse(data);
    switch (value.type) {
      case 'content_block_start': {
        const block = object(value.content_block);
        if (block.type === 'text') await emit(text(block.text));
        break;
      }
      case 'content_block_delta': {
        const delta = object(value.delta);
        if (delta.type === 'text_delta') await emit(text(delta.text));
        break;
      }
      case 'message_delta':
        finish = object(value.delta).stop_reason ?? finish;
        break;
      case 'message_stop':
        if (finish == null) throw new ApplicationError('ai-stream-truncated');
        messagesFinish(finish);
        return true;
      case 'error':
        throw providerError(value.error);
    }
    return false;
  };
}

interface ProviderAdapter {
  request(
    messages: AiTextMessage[],
    model: string,
    stream: boolean,
  ): JsonObject;
  authorize(headers: Headers, key: string | null): void;
  receive(value: JsonObject, emit: EmitText): Promise<void>;
  stream(emit: EmitText): ApplyStreamEvent;
}

function bearer(headers: Headers, key: string | null) {
  if (key) headers.set('Authorization', `Bearer ${key}`);
}

const providers: Record<AiProtocol, ProviderAdapter> = {
  'openai-chat': {
    stream: chatEvents,
    request: (messages, model, stream) => ({
      model,
      stream,
      store: false,
      messages: [{ role: 'system', content: scope }, ...messages],
    }),
    authorize: bearer,
    async receive(value, emit) {
      const choice = object(array(value.choices)[0]);
      const message = object(choice.message);
      if (typeof message.content === 'string') await emit(message.content);
      if (typeof message.refusal === 'string') await emit(message.refusal);
      chatFinish(choice.finish_reason);
    },
  },
  'openai-responses': {
    stream: responseEvents,
    request: (input, model, stream) => ({
      model,
      stream,
      store: false,
      instructions: scope,
      input,
    }),
    authorize: bearer,
    async receive(value, emit) {
      if (value.status === 'failed') throw providerError(value.error ?? {});
      await emit(responseText(value));
      responseFinish(value);
    },
  },
  'anthropic-messages': {
    stream: messagesEvents,
    request: (messages, model, stream) => ({
      model,
      stream,
      system: scope,
      max_tokens: 4096,
      messages,
    }),
    authorize(headers, key) {
      headers.set('anthropic-version', '2023-06-01');
      headers.set('anthropic-dangerous-direct-browser-access', 'true');
      if (key) headers.set('x-api-key', key);
    },
    async receive(value, emit) {
      const content = array(value.content)
        .map(object)
        .filter((block) => block.type === 'text');
      await emit(content.map((block) => text(block.text)).join(''));
      messagesFinish(value.stop_reason);
    },
  },
};

function statusError(status: number) {
  if (status === 401 || status === 403)
    return new ApplicationError('unauthorized');
  if (status === 429 || status === 529)
    return new ApplicationError('rate-limited');
  if ([400, 404, 405, 415, 422, 501].includes(status))
    return new ApplicationError('ai-capability');
  return new ApplicationError('ai-provider');
}

async function* readBody(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  streaming = false,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  // Real fetch aborts the network body. Cancelling the reader also unblocks a pending read.
  const abort = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', abort, { once: true });
  let bytes = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read().catch(() => {
        signal.throwIfAborted();
        throw new ApplicationError(
          streaming ? 'ai-stream-truncated' : 'network',
        );
      });
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyLength) throw new ApplicationError('ai-incomplete');
      yield decoder.decode(value, { stream: true });
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    signal.removeEventListener('abort', abort);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function* serverSentData(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  let pending = '';
  let data: string[] = [];
  let endedWithCr = false;
  for await (const chunk of readBody(body, signal, true)) {
    if (!chunk) continue;
    const source: string =
      endedWithCr && chunk.startsWith('\n') ? chunk.slice(1) : chunk;
    let start = 0;
    for (const ending of source.matchAll(/\r\n|\r|\n/g)) {
      const index = ending.index;
      const line = pending + source.slice(start, index);
      pending = '';
      start = index + ending[0].length;
      if (!line && data.length) {
        yield data.join('\n');
        data = [];
      } else if (line === 'data' || line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }
    pending += source.slice(start);
    endedWithCr = source.endsWith('\r');
  }
}

export function createAiTextProvider(fetcher: AiFetch): AiTextProvider {
  return async (target, key, messages, signal, emit) => {
    const adapter = providers[target.protocol];
    const headers = new Headers({
      'Content-Type': 'application/json',
      Accept: target.streaming ? 'text/event-stream' : 'application/json',
    });
    adapter.authorize(headers, key);
    // Chrome may shut down the worker when fetch takes 30 seconds to receive headers.
    const headersController = new AbortController();
    const headersTimeout = setTimeout(
      () => headersController.abort(new ApplicationError('ai-timeout')),
      25_000,
    );
    let response: Response;
    try {
      response = await fetcher(target.endpoint, {
        method: 'POST',
        headers,
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, headersController.signal]),
        body: JSON.stringify(
          adapter.request(messages, target.model, target.streaming),
        ),
      });
    } catch (error) {
      if (headersController.signal.aborted)
        throw new ApplicationError('ai-timeout');
      throw error;
    } finally {
      clearTimeout(headersTimeout);
    }
    if (
      response.type === 'opaqueredirect' ||
      response.redirected ||
      (response.status >= 300 && response.status < 400)
    ) {
      void response.body?.cancel().catch(() => undefined);
      throw new ApplicationError('ai-redirect');
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    if (!response.body) throw new ApplicationError('invalid-response');
    const isStream = /^text\/event-stream\s*(?:;|$)/i.test(
      response.headers.get('content-type') ?? '',
    );
    if (target.streaming !== isStream) {
      void response.body.cancel().catch(() => undefined);
      throw new ApplicationError('ai-capability');
    }
    if (isStream) {
      const acceptEvent = adapter.stream(emit);
      for await (const data of serverSentData(response.body, signal)) {
        if (await acceptEvent(data)) return;
      }
      throw new ApplicationError('ai-stream-truncated');
    }
    let body = '';
    for await (const chunk of readBody(response.body, signal)) body += chunk;
    const value = parse(body);
    if (value.error) throw providerError(value.error);
    await adapter.receive(value, emit);
  };
}
