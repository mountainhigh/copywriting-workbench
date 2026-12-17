import { AppSettings } from '../types/workbench';
import { formatDiagnostic } from './diagnostics';
import { assertNoSensitiveContent } from './sensitiveContent';

export interface StreamCallbacks {
  onChunk: (partialText: string) => void;
  onDone: (fullText: string) => void;
  onError: (errMsg: string) => void;
}

/** Main-process caller only. Never run this from the production web renderer. */
export async function streamChatCompletion(
  settings: Pick<AppSettings, 'apiBaseUrl'|'apiKey'|'modelName'>,
  messages: Array<{ role: 'system'|'user'|'assistant'; content: string }>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  if (!settings.apiKey?.trim()) { callbacks.onError(formatDiagnostic({ kind: 'apiKey' })); return; }
  for (const { content } of messages) assertNoSensitiveContent(content);
  const endpoint = `${settings.apiBaseUrl.replace(/\/+$/, '')}/chat/completions`;
  const request = () => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey.trim()}`, Accept: 'text/event-stream' },
      body: JSON.stringify({ model: settings.modelName, messages, stream: true, temperature: 0.68 }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'manual',
    });
  let response: Response;
  const timeout = AbortSignal.timeout(90_000);
  try {
    response = await request();
  } catch (error) {
    if (signal?.aborted) return;
    callbacks.onError(formatDiagnostic({ error })); return;
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    callbacks.onError(formatDiagnostic({ redirected: true, status: response.status, contentType })); return;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    callbacks.onError(formatDiagnostic({ status: response.status, contentType })); return;
  }
  if (/html/i.test(contentType)) {
    await response.body?.cancel().catch(() => undefined);
    callbacks.onError(formatDiagnostic({ contentType })); return;
  }
  if (!response.body) { callbacks.onError('模型网关未返回流式响应。请检查网关服务状态。'); return; }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let ended = false;
  const consume = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (data === '[DONE]') { ended = true; return; }
    try {
      const parsed = JSON.parse(data);
      if (parsed.error) throw new Error('stream-error');
      const delta = parsed.choices?.[0]?.delta?.content;
      if (typeof delta === 'string') { fullText += delta; callbacks.onChunk(fullText); }
    } catch { callbacks.onError('模型服务返回了无法识别的流式数据'); }
  };
  try {
    while (!ended) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/); buffer = lines.pop() ?? '';
      for (const line of lines) consume(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
    if (!fullText.trim()) callbacks.onError('模型服务未生成内容，请检查模型配置');
    else callbacks.onDone(fullText);
  } catch (error) {
    if (signal?.aborted) return;
    callbacks.onError(formatDiagnostic({ error }));
  } finally { reader.releaseLock(); }
}
