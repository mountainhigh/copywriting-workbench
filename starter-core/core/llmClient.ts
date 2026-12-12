import { AppSettings } from '../types/workbench';

export interface StreamCallbacks {
  onChunk: (partialText: string) => void;
  onDone: (fullText: string) => void;
  onError: (errMsg: string) => void;
}

/**
 * OpenAI 兼容 SSE 流式请求客户端（支持接入公司自有 Token 网关）
 * 当未配置 apiKey 且开启 demoMockEnabled 时，自动提供本地零报错演示流。
 */
export async function streamChatCompletion(
  settings: AppSettings,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  if (!settings.apiKey.trim() && settings.demoMockEnabled) {
    await runDemoMockStream(callbacks, signal);
    return;
  }

  if (!settings.apiKey.trim()) {
    callbacks.onError('请先在右上角【系统设置】中填写公司下发的 API Key，或开启本地演示模式。');
    return;
  }

  const baseUrl = settings.apiBaseUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/chat/completions`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: settings.modelName || 'gpt-4o-mini',
        messages,
        stream: true,
        temperature: 0.68,
      }),
      signal,
    });

    if (!res.ok) {
      callbacks.onError(`接口请求失败 (${res.status})，请检查模型配置或服务状态。`);
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) {
      callbacks.onError('当前浏览器环境不支持流式响应读取。');
      return;
    }

    const decoder = new TextDecoder('utf-8');
    let fullText = '';
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') continue;

        try {
          const parsed = JSON.parse(dataStr);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string') {
            fullText += delta;
            callbacks.onChunk(fullText);
          }
        } catch {
          // 忽略半包 JSON 碎片
        }
      }
    }

    callbacks.onDone(fullText);
  } catch (err: unknown) {
    if ((err as Error)?.name === 'AbortError') return;
    callbacks.onError(`网络异常：${(err as Error)?.message || '请检查网络或网关地址'}`);
  }
}

async function runDemoMockStream(callbacks: StreamCallbacks, signal?: AbortSignal): Promise<void> {
  const demoOutput = `### 朋友圈主文 A
【演示样例，非真实业绩】今天试着把零散的工作笔记整理成一份知识库，发现重要的是先整理好可公开素材，再让 AI 按自己的风格写作。
### 朋友圈主文 B
【演示样例】写文案不必从空白开始。把自己的观点、案例和表达习惯交给 AI，先生成草稿，再检查事实。
### 朋友圈主文 C
【演示样例】你有没有试过让 AI 按自己的工作方法写文案？先整理一份个人知识库，看看有什么变化。
### 评论区神补刀
有兴趣的朋友可以交流一下知识库的整理方法。
### 配图建议
拍摄脱敏后的知识库目录。
### 公众号备选标题
1. 如何建立个人知识库
2. 让 AI 更懂你的表达风格
3. 从工作记录到文案草稿
### 公众号正文
【演示样例】整理公开素材，确定表达风格，生成草稿并人工校对，不虚构案例及数据。
### 视频号视觉与标签
封面：让 AI 更懂你
### 视频号60秒分镜表
| 时间轴 | 口播 | 画面 |
|---|---|---|
| 0-60秒 | 整理素材，再生成草稿。 | 知识库目录 |
### 纯净口播逐字稿
这是演示样例。先整理可以公开的素材和个人表达风格，再让 AI 生成草稿，最后人工检查事实。`;

  let cursor = 0;
  while (cursor < demoOutput.length) {
    if (signal?.aborted) return;
    cursor = Math.min(demoOutput.length, cursor + 28);
    callbacks.onChunk(demoOutput.slice(0, cursor));
    await new Promise((r) => setTimeout(r, 25));
  }
  callbacks.onDone(demoOutput);
}
