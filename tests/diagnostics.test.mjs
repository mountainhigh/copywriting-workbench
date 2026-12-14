import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
after(() => vite.close());
const { diagnoseFailure, formatDiagnostic } = await vite.ssrLoadModule('/src/core/diagnostics.ts');

test('模型连通诊断区分授权、Key、网络、门户、超时和暂不可用', () => {
  assert.match(formatDiagnostic({ kind: 'license' }), /尚未激活/);
  assert.match(formatDiagnostic({ status: 401 }), /API Key.*多余空格/);
  assert.match(formatDiagnostic({ error: new TypeError('fetch failed') }), /网络无法连接.*手机热点/);
  assert.match(formatDiagnostic({ redirected: true }), /酒店 Wi-Fi.*手机热点/);
  assert.match(formatDiagnostic({ status: 504 }), /响应超时/);
  const gateway = diagnoseFailure({ status: 503 });
  assert.match(gateway.message, /暂时不可用/);
  assert.doesNotMatch(gateway.message, /超时/);
});
