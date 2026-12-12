// 发布配置：公司调整网关、默认模型或门户路径时，从这里统一替换。
export const DEFAULT_API_BASE_URL = 'https://token.zhisuaninfo.com/v1';
export const DEFAULT_MODEL_NAME = 'DeepSeek-V4.1-Flash';

// 发布前核对官网注册网址和充值控制台的最终链接。
export const REGISTER_KEY_URL = 'https://token.zhisuaninfo.com/';
export const RECHARGE_CONSOLE_URL =
  'https://token.zhisuaninfo.com/dashboard/overview';
export const ENTERPRISE_CONSULTATION_TEXT =
  '请通过公司官网联系企业服务团队，预约 30 分钟企业 AI 落地体检。预约时可提供行业、团队规模和主要业务场景。';

export type GatewayTokenUsage = { inputTokens: number; outputTokens: number };
export type GatewayUsageSummary = GatewayTokenUsage & {
  requestCount: number;
  missingUsageCount: number;
  unpricedCount: number;
  estimatedCny: number | null;
};

type EstimateRate = {
  baseUrl: string;
  model: string;
  inputCnyPerMillion: number;
  outputCnyPerMillion: number;
};

// 发布前填入公司确认的人民币单价（每百万输入/输出 Token）。
// 网关使用分时或缓存计价时，可填用于保守估算的公司确认单价；实际账单以官网为准。
export const GATEWAY_ESTIMATE_RATES: readonly EstimateRate[] = [];

export const EMPTY_GATEWAY_USAGE: GatewayUsageSummary = {
  inputTokens: 0,
  outputTokens: 0,
  requestCount: 0,
  missingUsageCount: 0,
  unpricedCount: 0,
  estimatedCny: null,
};

function safeCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

export function normalizeGatewayUsage(value: unknown): GatewayUsageSummary {
  if (!value || typeof value !== 'object') return { ...EMPTY_GATEWAY_USAGE };
  const usage = value as Partial<GatewayUsageSummary>;
  const requestCount = safeCount(usage.requestCount);
  const missingUsageCount = Math.min(
    requestCount,
    safeCount(usage.missingUsageCount)
  );
  const unpricedCount = Math.min(
    requestCount - missingUsageCount,
    safeCount(usage.unpricedCount)
  );
  return {
    inputTokens: safeCount(usage.inputTokens),
    outputTokens: safeCount(usage.outputTokens),
    requestCount,
    missingUsageCount,
    unpricedCount,
    estimatedCny:
      typeof usage.estimatedCny === 'number' &&
      Number.isFinite(usage.estimatedCny) &&
      usage.estimatedCny >= 0
        ? usage.estimatedCny
        : null,
  };
}

export function recordGatewayUsage(
  current: GatewayUsageSummary,
  apiBaseUrl: string,
  modelName: string,
  usage?: GatewayTokenUsage,
  rates: readonly EstimateRate[] = GATEWAY_ESTIMATE_RATES
): GatewayUsageSummary {
  const next = normalizeGatewayUsage(current);
  next.requestCount += 1;
  if (!usage) {
    next.missingUsageCount += 1;
    return next;
  }

  const input = safeCount(usage.inputTokens);
  const output = safeCount(usage.outputTokens);
  next.inputTokens += input;
  next.outputTokens += output;

  const endpoint = apiBaseUrl.replace(/\/+$/, '');
  const rate = rates.find(
    (item) =>
      item.baseUrl.replace(/\/+$/, '') === endpoint && item.model === modelName
  );
  if (
    !rate ||
    !Number.isFinite(rate.inputCnyPerMillion) ||
    !Number.isFinite(rate.outputCnyPerMillion) ||
    rate.inputCnyPerMillion < 0 ||
    rate.outputCnyPerMillion < 0
  ) {
    next.unpricedCount += 1;
    return next;
  }

  next.estimatedCny =
    (next.estimatedCny ?? 0) +
    (input * rate.inputCnyPerMillion + output * rate.outputCnyPerMillion) /
      1_000_000;
  return next;
}

export function maskApiKey(key: string): string {
  const value = key.trim();
  const prefix = value.startsWith('sk-') ? 'sk-' : '';
  return value.length > prefix.length + 4
    ? `${prefix}****${value.slice(-4)}`
    : `${prefix}****`;
}

export function isGatewayKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{4,4093}$/.test(value.trim());
}
