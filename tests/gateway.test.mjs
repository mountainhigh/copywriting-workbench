import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { createServer as createViteServer } from 'vite';

const vite = await createViteServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const {
  DEFAULT_MODEL_NAME,

  maskApiKey,
} = await vite.ssrLoadModule('/src/core/config.ts');
const { streamChatCompletion } = await vite.ssrLoadModule('/src/core/llmClient.ts');

test('API Key 脱敏', () => {
  assert.equal(maskApiKey('sk-abc1234567'), 'sk-****4567');
  assert.equal(maskApiKey('1234'), '****');
});

test('SSE 分块解码，仅取正文且不请求用量', async (t) => {
  const payloads = [];
  const mock = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const payload = JSON.parse(body);
    payloads.push(payload);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const data = Buffer.from(
      'data: {"choices":[{"delta":{"content":"测试正文"}}]}\r\n\r\ndata: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":4}}\r\n\r\ndata: [DONE]',
    );
    const split = data.indexOf(Buffer.from('测试')) + 1;
    res.write(data.subarray(0, split));
    res.end(data.subarray(split));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => mock.close());
  let final;
  const errors = [];
  await streamChatCompletion(
    {
      apiBaseUrl: `http://127.0.0.1:${mock.address().port}/v1`,
      apiKey: 'sk-fixture',
      modelName: DEFAULT_MODEL_NAME,
    },
    [{ role: 'user', content: '请生成一份虚构测试稿' }],
    {
      onChunk() {},
      onDone: (text) => {
        final = text;
      },
      onError: (error) => errors.push(error),
    },
  );
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].stream_options, undefined);
  assert.equal(final, '测试正文');
  assert.deepEqual(errors, []);
});
