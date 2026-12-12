// 发布配置：公司调整网关、默认模型或门户路径时，从这里统一替换。
export const DEFAULT_API_BASE_URL = 'https://token.zhisuaninfo.com/v1';
export const DEFAULT_MODEL_NAME = 'DeepSeek-V4.1-Flash';

// 发布前核对官网注册网址的最终链接。
export const REGISTER_KEY_URL = 'https://token.zhisuaninfo.com/';
export const ENTERPRISE_CONSULTATION_TEXT =
  '请通过公司官网联系企业服务团队，预约 30 分钟企业 AI 落地体检。预约时可提供行业、团队规模和主要业务场景。';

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
