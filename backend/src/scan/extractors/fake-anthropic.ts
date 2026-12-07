// Test helper: a fake fetch that stands in for the Anthropic API. Every request
// is recorded (URL, headers, parsed JSON body) so a spec can assert exactly
// what would have been sent; each reply is scripted. Nothing leaves the
// process. Used only by specs (installed with useAnthropicFetchForTests).

// The parts of a Messages request body the specs look at.
export interface SentMessageBody {
  model: string;
  system: string;
  tools?: unknown;
  tool_choice?: unknown;
  output_config: {
    effort?: string;
    format: { type: string; schema: { required: string[] } };
  };
  messages: {
    role: string;
    content: {
      type: string;
      source?: { type: string; media_type: string; data: string };
    }[];
  }[];
}

export function sentBody(r: RecordedRequest): SentMessageBody {
  return r.body as SentMessageBody;
}

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export type FakeReply =
  | {
      kind: 'json';
      status: number;
      body: unknown;
      headers?: Record<string, string>;
    }
  | { kind: 'throw'; error: Error };

export function messageReply(
  payload: unknown,
  opts: {
    stopReason?: string;
    inputTokens?: number;
    outputTokens?: number;
    rawText?: string;
  } = {},
): FakeReply {
  return {
    kind: 'json',
    status: 200,
    body: {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'claude-haiku-5-5',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'text', text: opts.rawText ?? JSON.stringify(payload) },
      ],
      stop_reason: opts.stopReason ?? 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: opts.inputTokens ?? 5200,
        output_tokens: opts.outputTokens ?? 900,
      },
    },
  };
}

export function errorReply(
  status: number,
  type: string,
  headers: Record<string, string> = {},
): FakeReply {
  return {
    kind: 'json',
    status,
    headers: { 'retry-after-ms': '5', ...headers },
    body: { type: 'error', error: { type, message: `${type} (fake)` } },
  };
}

export function timeoutReply(): FakeReply {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return { kind: 'throw', error: e };
}

export function createFakeAnthropic(replies: FakeReply[] | (() => FakeReply)) {
  const requests: RecordedRequest[] = [];
  const queue = Array.isArray(replies) ? [...replies] : null;
  const fetchImpl = ((
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    let body: unknown = null;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    requests.push({ url, method: init?.method ?? 'GET', headers, body });
    const reply = queue ? queue.shift() : (replies as () => FakeReply)();
    if (!reply)
      return Promise.reject(new Error('fake anthropic: no reply scripted'));
    if (reply.kind === 'throw') return Promise.reject(reply.error);
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: {
          'content-type': 'application/json',
          ...(reply.headers ?? {}),
        },
      }),
    );
  }) as typeof fetch;
  return { fetch: fetchImpl, requests };
}

// A schema-valid answer for a two-line Arabic/English receipt.
export const SAMPLE_AI_ANSWER = {
  document: {
    supplier_name: 'مزرعة الورود',
    invoice_number: 'INV-1042',
    invoice_date: '2026-12-01',
    currency: 'AED',
    subtotal: 135,
    tax: 6.75,
    total: 141.75,
    uncertain_fields: [],
  },
  lines: [
    {
      name_as_written: 'ورد أحمر',
      quantity: 50,
      unit: 'stems',
      unit_price: 1.5,
      line_total: 75,
      uncertain_fields: [],
    },
    {
      name_as_written: 'Eucalyptus bunch',
      quantity: 4,
      unit: 'bunch',
      unit_price: 15,
      line_total: 60,
      uncertain_fields: [],
    },
  ],
};
