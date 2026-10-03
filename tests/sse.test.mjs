import assert from 'node:assert/strict';
import test from 'node:test';

import { readEventStream } from '../lib/sse.js';

test('reconstruye eventos SSE aunque el JSON llegue fragmentado', async () => {
  const encoder = new TextEncoder();
  const parts = ['data: {"type":"message.', 'delta","text":"hola"}\n\n', 'data: {"type":"message.done"}\n\n'];
  const stream = new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
  const events = [];
  for await (const event of readEventStream(stream)) events.push(event);
  assert.deepEqual(events, [
    { type: 'message.delta', text: 'hola' },
    { type: 'message.done' },
  ]);
});
