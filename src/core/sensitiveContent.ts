const sensitivePatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:sk-[\w-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,})\b|BEGIN [\w ]*PRIVATE KEY|\bBearer\s+[\w.+/=-]{12,}/i, '密钥或访问令牌'],
  [/(?:^|\D)1[3-9]\d(?:[ -]?\d){8}(?!\d)/, '手机号'],
  [/(?:^|\D)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX](?![\dX])/i, '身份证号'],
  [/(?:密码|银行卡号|银行账号|私钥|(?:api[_ -]?key|password))\s*[:=]\s*["']?[\w+/=-]{6,}/i, '明文凭据或银行账号'],
  [/(?:^|[\s【\[（(])(?:内部机密|绝密|仅限内部使用|严禁外发|禁止外发)(?=$|[\s】\]）):。])/m, '内部保密标记'],
];

export function assertNoSensitiveContent(text: string) {
  const normalized = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');
  for (const [pattern, label] of sensitivePatterns) {
    if (pattern.test(normalized)) throw Error(`本机检测到疑似${label}，已停止发送。请检查素材、附件或知识库，脱敏后重试。`);
  }
}
