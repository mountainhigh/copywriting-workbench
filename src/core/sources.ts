import type { BaseRow } from '../types/creative';

export type SearchProvider = 'tikhub' | 'hn' | 'brave';
export type SearchRange = 'pd' | 'pw' | 'pm';
export type SearchInput = {
  provider: SearchProvider;
  query: string;
  range: SearchRange;
  refresh?: boolean;
};
export interface SearchResponse {
  items: SourceItem[];
  searchedAt: number;
  provider: string;
  warnings: string[];
}
export interface SourceItem extends BaseRow {
  kind: 'SEARCH' | 'MANUAL';
  title: string;
  url?: string;
  domain?: string;
  snippet: string;
  publishedAt?: string;
  submittedAt?: string;
  dateEvidence?: string;
  fetchedAt?: number;
  provider?: string;
  query?: string;
  isSaved: boolean;
  canonicalUrlKey: string;
  verification: 'VERIFIED_DATE' | 'UNKNOWN_DATE' | 'USER_PROVIDED';
}

export function safeUrl(input: string): string | null {
  if (
    typeof input !== 'string' ||
    input.length > 4096 ||
    !/^https?:\/\/[^/\\\s]/i.test(input) ||
    /[\u0000-\u001f\u007f\\]/.test(input)
  )
    return null;
  try {
    const url = new URL(input);
    if (url.username || url.password || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Keep the original URL for opening. Only the de-duplication key loses tracking parameters.
export function canonicalUrl(url: string): string {
  const clean = safeUrl(url);
  if (!clean) throw Error('请输入有效的 HTTP(S) 来源链接');
  const parsed = new URL(clean);
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^(utm_(source|medium|campaign|term|content|id)|gclid|fbclid|msclkid)$/i.test(key)) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.href;
}

export function manualSource(
  base: BaseRow,
  title: string,
  snippet: string,
  link: string,
  date: string,
): SourceItem {
  title = title.trim();
  snippet = snippet.trim();
  link = link.trim();
  if (!title || !snippet) throw Error('请填写素材标题和正文或摘要');
  const url = safeUrl(link) ?? undefined;
  if (link && !url) throw Error('来源链接仅支持不含凭据的 HTTP(S) 地址');
  if (
    date &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      !new Date(date).toISOString().startsWith(date))
  ) {
    throw Error('请检查来源日期');
  }
  return {
    ...base,
    kind: 'MANUAL',
    title,
    snippet,
    url,
    domain: url ? new URL(url).hostname : undefined,
    publishedAt: date || undefined,
    verification: 'USER_PROVIDED',
    isSaved: true,
    canonicalUrlKey: url ? canonicalUrl(url) : base.id,
  };
}
