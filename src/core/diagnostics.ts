export type DiagnosticCode =
  | 'LICENSE'
  | 'API_KEY'
  | 'NETWORK'
  | 'CAPTIVE_PORTAL'
  | 'TIMEOUT'
  | 'GATEWAY'
  | 'UNKNOWN';

export type Diagnostic = { code: DiagnosticCode; message: string; action: string };
export type DiagnosticInput = {
  kind?: 'license' | 'apiKey' | 'network';
  status?: number;
  contentType?: string;
  redirected?: boolean;
  error?: unknown;
};

export function diagnoseFailure(input: DiagnosticInput = {}): Diagnostic {
  const status = input.status;
  const error = input.error as { name?: string; code?: string; cause?: { code?: string } } | undefined;
  const errorCode = `${error?.code ?? ''} ${error?.cause?.code ?? ''}`.toUpperCase();
  const errorName = error?.name ?? '';
  const html = /(?:text\/html|application\/xhtml)/i.test(input.contentType ?? '');

  if (input.kind === 'license')
    return {
      code: 'LICENSE',
      message: '软件尚未激活或授权已到期。',
      action: '请在激活页粘贴本机对应的有效激活码，再重试。',
    };
  if (input.redirected || html || status === 301 || status === 302 || status === 303 || status === 307 || status === 308)
    return {
      code: 'CAPTIVE_PORTAL',
      message: '网络可能被酒店 Wi-Fi 登录页或网关拦截。',
      action: '先在浏览器完成 Wi-Fi 登录；若仍失败，切换手机热点后重试，并检查模型服务地址。',
    };
  if (input.kind === 'apiKey' || status === 401 || status === 403)
    return {
      code: 'API_KEY',
      message: 'API Key 未填写、无效或当前模型无权使用。',
      action: '在模型设置中重新保存 Key，核对是否粘贴了多余空格，并确认它对应的模型网关和模型权限。',
    };
  if (
    status === 408 ||
    status === 504 ||
    errorName === 'TimeoutError' ||
    errorName === 'ETIMEDOUT' ||
    errorCode.includes('ETIMEDOUT')
  )
    return {
      code: 'TIMEOUT',
      message: '模型网关响应超时。',
      action: '检查网关状态和模型名称，稍后重试或联系网关管理员。',
    };
  if (
    input.kind === 'network' ||
    errorName === 'TypeError' ||
    ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ERR_NETWORK'].some((c) => errorCode.includes(c))
  )
    return {
      code: 'NETWORK',
      message: '网络无法连接到模型网关。',
      action: '检查网络、DNS、代理和 Base URL；可切换手机热点后重试。',
    };
  if (status === 502 || status === 503)
    return {
      code: 'GATEWAY',
      message: '模型网关暂时不可用。',
      action: '请稍后重试；如持续发生，请联系网关管理员。',
    };
  if (typeof status === 'number')
    return {
      code: 'GATEWAY',
      message: `模型网关返回 HTTP ${status}。`,
      action: '检查网关地址、模型名称和服务状态；不要在错误详情中粘贴 API Key。',
    };
  return {
    code: 'UNKNOWN',
    message: '模型请求未能完成。',
    action: '重新测试模型连接；如持续失败，请联系模型网关管理员。',
  };
}

export function formatDiagnostic(input: DiagnosticInput = {}): string {
  const result = diagnoseFailure(input);
  return `${result.message}${result.action}`;
}
