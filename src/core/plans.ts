import type { ContentAnalysis } from '../types/creative';

// The selected day is a calendar value. Read the user's local day once and
// advance calendar fields independently of time-zone offsets or DST changes.
export function localDay(now = new Date()): string {
  return [
    String(now.getFullYear()).padStart(4, '0'),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

export function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
  const date = new Date(day + 'T12:00:00Z');
  return Number.isFinite(+date) && date.toISOString().startsWith(day);
}

export function shiftDay(day: string, days: number): string {
  if (!validDay(day) || !Number.isInteger(days)) throw Error('请选择有效的日期');
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  if (!(date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999)) throw Error('日期超出有效范围');
  return date.toISOString().slice(0, 10);
}

export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, slot) => shiftDay(start, slot));
}

type Scheduled = {
  id: string;
  date: string;
  status: string;
  sessionId?: string;
  workId?: string;
  revision?: number;
  draftAssetId?: string;
  updatedAt: number;
};

export function replaceable(entry: Scheduled) {
  return entry.status === 'TODO' && !entry.draftAssetId && !entry.sessionId && !entry.workId;
}

export function openSlots(dates: string[], entries: Scheduled[], replaceIds: string[]) {
  return dates.flatMap((day, slot) => {
    const booked = entries.filter((entry) => entry.date === day);
    const targets = booked.filter((entry) => replaceIds.includes(entry.id) && replaceable(entry));
    return !booked.length || targets.length === 1 ? [slot] : [];
  });
}

// Verify again with fresh rows inside the write transaction. Never remove a
// selected TODO unless a new suggestion actually occupies its day.
export function replacementIds(
  dates: string[],
  suggestions: { slot: number }[],
  frequency: number,
  before: Scheduled[],
  current: Scheduled[],
  selected: string[],
): string[] {
  if (
    dates.length !== 7 ||
    !Number.isInteger(frequency) ||
    frequency < 1 ||
    frequency > 7 ||
    suggestions.length !== frequency
  )
    throw Error('计划篇数不符，请重新生成');
  const slots = new Set(openSlots(dates, before, selected));
  const ids: string[] = [];
  for (const { slot } of suggestions) {
    if (!Number.isInteger(slot) || !slots.delete(slot)) throw Error('计划日期冲突，请重新生成');
    const date = dates[slot];
    const old = before.filter((x) => x.date === date);
    const fresh = current.filter((x) => x.date === date);
    verifySchedule(old, fresh);
    const target = fresh.find((x) => selected.includes(x.id) && replaceable(x));
    if (target) ids.push(target.id);
  }
  return ids;
}

export function checkConflicts(entries: Scheduled[], date: string, currentId?: string) {
  if (!validDay(date)) throw Error('请选择有效的日期');
  return entries.filter((item) => item.id !== currentId && item.date === date);
}

export function verifySchedule(expected: Scheduled[], actual: Scheduled[]) {
  if (
    expected.length !== actual.length ||
    expected.some(
      (a) =>
        !actual.some(
          (b) =>
            a.id === b.id &&
            a.updatedAt === b.updatedAt &&
            a.date === b.date &&
            a.status === b.status &&
            a.revision === b.revision &&
            a.workId === b.workId &&
            a.sessionId === b.sessionId &&
            a.draftAssetId === b.draftAssetId,
        ),
    )
  )
    throw Error('计划已更改，请重新检查日期后确认');
}

export function checkArticle(text: string) {
  const trimmed = text.trim();
  if (!trimmed || trimmed.split(/\s+/).every((word) => /^(?:[a-z][\w+.-]*:|www\.)\S+$/i.test(word)))
    throw Error('请粘贴作品正文，链接不会自动抓取');
  return trimmed;
}

// A saved method must never carry the original article, source URL or metrics into future tasks.
export function methodFromAnalysis(result: ContentAnalysis) {
  return {
    kind: 'CONTENT_METHOD' as const,
    name: '创作方法 · ' + new Date(result.createdAt).toLocaleDateString(),
    rules: result.reuseRules.length
      ? result.reuseRules
      : result.sections.map((section) => section.method),
    avoid: result.avoid,
    sourceAnalysisId: result.id,
  };
}
