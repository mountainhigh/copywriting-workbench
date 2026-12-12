import { AppSettings } from '../types/workbench';

export interface StreamCallbacks {
  onChunk: (partialText: string) => void;
  onDone: (fullText: string) => void;
  onError: (errMsg: string) => void;
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
}

/** Main-process caller only. Never run this from the production web renderer. */
export async function streamChatCompletion(
  settings: Pick<AppSettings, 'apiBaseUrl'|'apiKey'|'modelName'>,
  messages: Array<{ role: 'system'|'user'|'assistant'; content: string }>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  if (!settings.apiKey?.trim()) { callbacks.onError('请先在设置中保存 API Key'); return; }
  const endpoint = `${settings.apiBaseUrl.replace(/\/+$/, '')}/chat/completions`;
  const request = (includeUsage: boolean) => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey.trim()}`, Accept: 'text/event-stream' },
      body: JSON.stringify({ model: settings.modelName, messages, stream: true, temperature: 0.68, ...(includeUsage ? { stream_options: { include_usage: true } } : {}) }),
      signal,
      redirect: 'manual',
    });
  let response: Response;
  try {
    response = await request(true);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return;
    callbacks.onError('无法连接模型服务，请检查网络和服务地址'); return;
  }
  if ((response.status === 400 || response.status === 422) && response.headers.get('content-type')?.includes('json')) {
    let body = '';
    try { body = await response.clone().text(); } catch { /* keep original response */ }
    if (/stream_options|include_usage/i.test(body) && /unsupported|unknown|invalid|unrecognized|not allowed/i.test(body)) {
      await response.body?.cancel();
      try { response = await request(false); }
      catch (error) {
        if ((error as Error)?.name === 'AbortError') return;
        callbacks.onError('无法连接模型服务，请检查网络和服务地址'); return;
      }
    }
  }
  if (!response.ok) { callbacks.onError(`模型服务请求失败（HTTP ${response.status}）`); return; }
  if (!response.body) { callbacks.onError('模型服务未返回流式响应'); return; }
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
      const usage = parsed.usage;
      const inputTokens = usage?.prompt_tokens ?? usage?.input_tokens;
      const outputTokens = usage?.completion_tokens ?? usage?.output_tokens;
      if (Number.isSafeInteger(inputTokens) && inputTokens >= 0 && Number.isSafeInteger(outputTokens) && outputTokens >= 0)
        callbacks.onUsage?.({ inputTokens, outputTokens });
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
    if ((error as Error)?.name === 'AbortError') return;
    callbacks.onError('读取模型响应失败，请稍后重试');
  } finally { reader.releaseLock(); }
}
