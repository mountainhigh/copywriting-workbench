import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { createServer as createViteServer } from 'vite';

const vite = await createViteServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: 'custom',
});
after(() => vite.close());
const {
  DEFAULT_API_BASE_URL,
  DEFAULT_MODEL_NAME,
  EMPTY_GATEWAY_USAGE,
  recordGatewayUsage,
  maskApiKey,
} = await vite.ssrLoadModule('/src/core/config.ts');
const { streamChatCompletion } = await vite.ssrLoadModule(
  '/src/core/llmClient.ts'
);

test('人民币估算按确认的网关与模型费率计算，未知费率及缺失用量不按零元累计', () => {
  const counts = { inputTokens: 1000, outputTokens: 2000 };
  const rate = [
    {
      baseUrl: DEFAULT_API_BASE_URL,
      model: DEFAULT_MODEL_NAME,
      inputCnyPerMillion: 2,
      outputCnyPerMillion: 6,
    },
  ];
  const measured = recordGatewayUsage(
    EMPTY_GATEWAY_USAGE,
    DEFAULT_API_BASE_URL,
    DEFAULT_MODEL_NAME,
    counts,
    rate
  );
  assert.equal(measured.estimatedCny, 0.014);
  const wrongGateway = recordGatewayUsage(
    measured,
    'https://other.test/v1',
    DEFAULT_MODEL_NAME,
    counts,
    rate
  );
  assert.equal(wrongGateway.estimatedCny, 0.014);
  assert.equal(wrongGateway.unpricedCount, 1);
  assert.equal(
    recordGatewayUsage(
      wrongGateway,
      DEFAULT_API_BASE_URL,
      DEFAULT_MODEL_NAME,
      undefined,
      rate
    ).missingUsageCount,
    1
  );
  assert.equal(
    recordGatewayUsage(
      EMPTY_GATEWAY_USAGE,
      DEFAULT_API_BASE_URL,
      DEFAULT_MODEL_NAME,
      counts,
      []
    ).estimatedCny,
    null
  );
  assert.equal(maskApiKey('sk-abc1234567'), 'sk-****4567');
  assert.equal(maskApiKey('1234'), '****');
});

test('使用 SSE 末帧的网关用量，并在不支持 stream_options 时只回退一次', async (t) => {
  const payloads = [];
  const mock = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const payload = JSON.parse(body);
    payloads.push(payload);
    if (payloads.length === 1) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            message: 'Unknown parameter stream_options',
            param: 'stream_options',
          },
        })
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const data = Buffer.from(
      'data: {"choices":[{"delta":{"content":"测试正文"}}]}\r\n\r\ndata: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":4}}\r\n\r\ndata: [DONE]'
    );
    const split = data.indexOf(Buffer.from('测试')) + 1;
    res.write(data.subarray(0, split));
    res.end(data.subarray(split));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => mock.close());
  let final;
  let usage;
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
      onUsage: (value) => {
        usage = value;
      },
    }
  );
  assert.equal(payloads.length, 2);
  assert.equal(payloads[0].stream_options.include_usage, true);
  assert.equal(payloads[1].stream_options, undefined);
  assert.equal(final, '测试正文');
  assert.deepEqual(usage, { inputTokens: 10, outputTokens: 4 });
  assert.deepEqual(errors, []);
});
