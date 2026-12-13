import { randomUUID } from 'node:crypto';
import { hash } from './directoryFiles';
import { activeFields, compareFields, combineTables, type ParseIssue } from '../src/core/directory';
import type { Change, Counts, Snapshot, Row } from './directoryData';
import type {
  DirectoryMaterial as Material,
  DirectoryRequest,
  DiffView,
  Fields,
  Mapping,
  ParsedRow,
  SourceSet,
} from '../src/types/directory';

export type DocumentInfo = {
  id: string;
  fileId: string;
  title: string;
  mapping: Mapping[];
  digest: string;
};
type Entry = {
  view: DiffView;
  row?: ParsedRow;
  old?: Material;
  target?: Row;
  originKey?: string;
  merged?: Fields;
};
export type Comparison = {
  entries: Entry[];
  docs: DocumentInfo[];
  setId: string;
  previous: Material[];
};
type Commit = Extract<DirectoryRequest, { action: 'commit' }>;
export const digest = (v: unknown) => hash(JSON.stringify(v));
const fieldHash = (fields: Fields) =>
  digest(Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const uuid = () => randomUUID();
const sameMap = (doc: DocumentInfo, m: Material) =>
  JSON.stringify(doc.mapping) === JSON.stringify(m.mapping);
export function sources(s: Snapshot): SourceSet[] {
  const sets = new Map<string, SourceSet>();
  for (const m of s.projectMaterials) {
    if (m.kind !== 'DOCUMENT') continue;
    let set = sets.get(m.sourceSetId);
    if (!set) sets.set(m.sourceSetId, (set = { id: m.sourceSetId, updatedAt: 0, docs: [] }));
    set.updatedAt = Math.max(set.updatedAt, m.updatedAt);
    set.docs.push({ id: m.docId, title: m.title, hash: m.sourceHash, mapping: m.mapping || [] });
  }
  return [...sets.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
export function compareImport(
  s: Snapshot,
  setId: string,
  docs: DocumentInfo[],
  rows: ParsedRow[],
  issues: ParseIssue[],
  missing: string[],
  complete: boolean,
): Comparison {
  const previous = s.projectMaterials.filter((r) => r.sourceSetId === setId);
  const byOrigin = new Map(previous.map((r) => [r.originKey, r]));
  const byDoc = new Map(docs.map((d) => [d.id, d]));
  const byFile = new Map(docs.map((d) => [d.fileId, d]));
  const works = new Map(s.draftAssets.map((t) => [t.id, t]));
  const topics = new Map(s.topicItems.map((t) => [t.id, t]));
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const eligible = combineTables(rows, issues);
  const keys = new Map<string, number>(),
    titles = new Map<string, Set<string>>();
  const titleKey = (r: ParsedRow) => digest([r.dataset, r.series, r.fields.title]);
  const workKey = (r: ParsedRow) => digest([r.series, r.key]);
  for (const r of eligible) {
    if (r.kind === 'WORK' && r.key) keys.set(workKey(r), 1 + (keys.get(workKey(r)) ?? 0));
    if (r.kind === 'TOPIC') {
      const k = titleKey(r);
      if (!titles.has(k)) titles.set(k, new Set());
      titles.get(k)!.add(r.key || uuid());
    }
  }
  const issue = (r: ParsedRow, message: string) =>
    issues.push({ fileId: r.fileId, line: r.locators.start, message });
  for (const r of eligible) {
    if (r.kind === 'TOPIC' && titles.get(titleKey(r))!.size > 1) {
      issue(r, '同名不同号或无编号重名，请核对后分批导入');
      continue;
    }
    const prefix = [setId, r.docId, r.dataset, r.series, r.kind];
    let key = digest([...prefix, r.key || uuid()]);
    if (r.keyless) {
      const related = previous.filter(
        (x) =>
          x.keyless &&
          x.docId === r.docId &&
          x.dataset === r.dataset &&
          x.series === r.series &&
          x.kind === r.kind,
      );
      const matches = related.filter(
        (x) => x.sourceHash === fieldHash(r.fields) || x.baseFields.title === r.fields.title,
      );
      if (matches.length === 1) key = matches[0].originKey;
      else if (related.length) {
        const group = eligible.filter(
          (x) =>
            x.docId === r.docId &&
            x.dataset === r.dataset &&
            x.series === r.series &&
            x.kind === r.kind,
        );
        if (related.length === 1 && group.length === 1 && r.kind !== 'TOPIC')
          key = related[0].originKey;
        else {
          issue(r, '缺少稳定编号，旧记录无法唯一匹配，请指定编号或新数据集');
          continue;
        }
      }
    }
    const old = byOrigin.get(key);
    const target = old?.targetId ? (r.kind === 'WORK' ? works : topics).get(old.targetId) : undefined;
    if (old?.targetId && (!target || target.materialId !== old.id)) {
      issue(r, '本机关联已变更，请核对原记录');
      continue;
    }
    if (
      r.kind === 'WORK' &&
      r.key &&
      (keys.get(workKey(r))! > 1 ||
        s.draftAssets.some(
          (x) => x.workNo === r.key && (x.series || '') === r.series && x.workId !== target?.workId,
        ))
    ) {
      issue(r, '系列内作品编号重复，请调整映射');
      continue;
    }
    if (seen.has(key)) {
      issue(r, '重复编号或章节，请修正映射');
      continue;
    }
    seen.add(key);
    const base = old?.baseFields || {};
    const local = old ? activeFields(old, r.kind === 'TOPIC' ? target : undefined) : {};
    if (
      old?.progressDocId &&
      !r.progressDocId &&
      !byDoc.has(old.progressDocId) &&
      !missing.includes(old.progressDocId)
    ) {
      r.progressDocId = old.progressDocId;
      if (base.progress) r.fields.progress = base.progress;
    }
    const { changes, conflicts, merged } = compareFields(base, local, r.fields);
    const protectedItem = ['RULE', 'METHOD', 'PROFILE', 'WORK', 'REFERENCE'].includes(r.kind);
    const candidate =
      !!old && protectedItem && (!!old.candidate || changes.some((k) => r.fields[k] !== local[k]));
    const status = !old
      ? 'NEW'
      : candidate
        ? 'CANDIDATE'
        : conflicts.length
          ? 'CONFLICT'
          : changes.length
            ? 'UPDATE'
            : old.sourceState !== 'CURRENT' || old.restricted !== r.restricted
              ? 'RESTORE'
              : 'SAME';
    const message = candidate
      ? '保留旧版，新内容仅生成候选。重新确认后需另行授权'
      : r.keyless && old
        ? '无编号，按已确认文档和标题或唯一章节匹配，请核实'
        : '';
    entries.push({
      row: r,
      old,
      target,
      originKey: key,
      merged,
      view: {
        id: uuid(),
        status,
        kind: r.kind,
        title: r.fields.title,
        file: byDoc.get(r.docId)!.title,
        line: r.locators.start,
        changes,
        conflicts: candidate ? [] : conflicts,
        old: base,
        local,
        incoming: r.fields,
        message,
        restricted: r.restricted,
      },
    });
  }
  for (const i of issues)
    entries.push({
      view: {
        id: uuid(),
        status: 'INVALID',
        title: '待核对',
        kind: 'DOCUMENT',
        file: byFile.get(i.fileId)?.title || '',
        line: i.line,
        changes: [],
        conflicts: [],
        old: {},
        local: {},
        incoming: {},
        message: i.message,
        restricted: true,
      },
    });
  // An incomplete scan (including narrowed mapping) can never produce inferred deletions.
  const all =
    complete &&
    !issues.length &&
    previous
      .filter((x) => x.kind === 'DOCUMENT' && x.sourceState !== 'DETACHED')
      .every((m) => {
        const d = byDoc.get(m.docId);
        return missing.includes(m.docId) || (d && sameMap(d, m));
      });
  if (all)
    for (const m of previous) {
      if (
        m.kind === 'DOCUMENT' ||
        m.sourceState === 'MISSING' ||
        m.sourceState === 'DETACHED' ||
        seen.has(m.originKey)
      )
        continue;
      entries.push({
        old: m,
        view: {
          id: uuid(),
          status: 'MISSING',
          title: m.title,
          kind: m.kind,
          file: previous.find((x) => x.kind === 'DOCUMENT' && x.docId === m.docId)?.title || '',
          line: m.locators.start,
          changes: [],
          conflicts: [],
          old: m.baseFields,
          local: m.localFields,
          incoming: {},
          message: '仅标为来源缺失，保留本机副本和关联',
          restricted: m.restricted,
        },
      });
    }
  return { entries, docs, setId, previous };
}
export function totals(views: DiffView[]) {
  const counts: Counts = {};
  for (const row of views) counts[row.status] = (counts[row.status] || 0) + 1;
  return counts;
}
export function detachChanges(s: Snapshot, setId: string): Change[] {
  return s.projectMaterials
    .filter((x) => x.sourceSetId === setId && x.sourceState !== 'DETACHED')
    .map((x) => ({
      table: 'projectMaterials',
      row: {
        ...x,
        reviewState: 'PENDING',
        sourceState: 'DETACHED',
        revision: x.revision + 1,
        updatedAt: Date.now(),
      },
    }));
}
export function prepareChanges(ws: string, comparison: Comparison, q: Commit) {
  const { entries, docs, setId, previous } = comparison;
  const changes: Change[] = [],
    counts: Counts = {};
  const now = Date.now(),
    batchId = uuid();
  const base = {
    workspaceId: ws,
    entityMode: 'PERSONAL',
    createdAt: now,
    updatedAt: now,
    revision: 1,
  } as const;
  const meta = {
    ...base,
    batchId,
    visibility: 'LOCAL',
    reviewState: 'PENDING',
    sourceSetId: setId,
    sourceState: 'CURRENT',
  } as const;
  const used = new Set<string>();
  const ids = new Map(entries.map((e) => [e.view.id, e.view]));
  if (
    !Array.isArray(q.skip) ||
    !q.resolutions ||
    [...q.skip, ...Object.keys(q.resolutions), ...Object.keys(q.candidates || {})].some(
      (id) => !ids.has(id),
    )
  )
    throw Error('选择已过期，请重新预览');
  const skip = new Set(q.skip);
  for (const { view: v, row: r, old, target, originKey, merged } of entries) {
    const status = skip.has(v.id) ? 'SKIP' : v.status;
    counts[status] = (counts[status] || 0) + 1;
    if (status === 'SKIP' || status === 'INVALID') continue;
    if (status === 'MISSING') {
      changes.push({
        table: 'projectMaterials',
        row: {
          ...old!,
          batchId,
          updatedAt: now,
          revision: old!.revision + 1,
          sourceState: 'MISSING',
          reviewState: 'PENDING',
        },
      });
      continue;
    }
    if (!r || !merged || !originKey) throw Error('资料格式异常');
    used.add(r.docId);
    if (r.progressDocId) used.add(r.progressDocId);
    if (status === 'SAME') continue;
    let fields = { ...merged };
    for (const name of v.conflicts) {
      const choice = q.resolutions[v.id]?.[name];
      if (choice !== 'LOCAL' && choice !== 'SOURCE') throw Error('有冲突字段尚未确认，请先处理或跳过');
      const selected = choice === 'LOCAL' ? v.local : v.incoming;
      if (selected[name] === undefined) delete fields[name];
      else fields[name] = selected[name];
    }
    let candidate: Fields | undefined;
    let history = old?.previous;
    if (status === 'CANDIDATE') {
      const decision = q.candidates?.[v.id];
      if (!decision) {
        if (old?.sourceState === 'CHANGED' && old.candidate && !v.changes.length) continue;
        fields = v.local;
        candidate = v.incoming;
      } else {
        if (
          !['LOCAL', 'SOURCE'].includes(decision.choice) ||
          typeof decision.reason !== 'string' ||
          !decision.reason.trim() ||
          decision.reason.length > 300
        )
          throw Error('请填写候选复核理由，最多 300 字');
        fields = decision.choice === 'SOURCE' ? v.incoming : v.local;
        history = [
          ...(history || []),
          {
            revision: old!.revision,
            fields: v.local,
            reason: decision.choice + ' ' + decision.reason.trim(),
          },
        ];
      }
    }
    const id = old?.id || uuid(),
      targetId = old?.targetId || (['TOPIC', 'WORK'].includes(r.kind) ? uuid() : undefined);
    const material: Material = {
      ...meta,
      id,
      targetId,
      originKey,
      kind: r.kind as Material['kind'],
      docId: r.docId,
      progressDocId: r.progressDocId,
      title: fields.title,
      text: fields.text ?? r.raw,
      locators: r.locators,
      restricted: r.restricted,
      baseFields: v.incoming,
      localFields: fields,
      createdAt: old?.createdAt || now,
      revision: (old?.revision || 0) + 1,
      sourceHash: fieldHash(v.incoming),
      candidate,
      previous: history,
      sourceState: candidate ? 'CHANGED' : 'CURRENT',
      keyless: r.keyless,
      series: r.series,
      dataset: r.dataset,
    };
    changes.push({ table: 'projectMaterials', row: material });
    if (r.kind === 'TOPIC' && targetId) {
      const tags = fields.people ? JSON.parse(fields.people) : [];
      const changed =
        target && ['title', 'angle', 'people', 'progress'].some((k) => fields[k] !== v.local[k]);
      if (!target || changed)
        changes.push({
          table: 'topicItems',
          row: {
            ...base,
            kind: 'IMPORTED',
            audience: '',
            value: '',
            reason: '',
            missingFacts: [],
            platformMode: 'ALL_IN_ONE',
            goal: '',
            sourceIds: [],
            strategyIds: [],
            status: 'SAVED',
            ...target,
            id: targetId,
            materialId: id,
            originKey,
            revision: (target?.revision || 0) + 1,
            updatedAt: now,
            series: r.series,
            externalNo: r.key || undefined,
            tags: target && fields.people === v.local.people ? target.tags : tags,
            title: fields.title,
            angle: fields.angle || '',
            sourceProgress: fields.progress,
          },
        });
    }
    // Imported works are immutable snapshots. Reviewing changed source text updates
    // its material only. A new editable revision must be created in the writing area.
    if (r.kind === 'WORK' && !target && targetId)
      changes.push({
        table: 'draftAssets',
        row: {
          ...base,
          id: targetId,
          title: fields.title,
          content: fields.text,
          entityType: 'PERSONAL',
          platform: 'ARTICLE',
          status: 'DRAFT',
          imported: true,
          materialId: id,
          workId: targetId,
          revisionNo: 1,
          editorialState: 'DRAFT',
          series: r.series,
          workNo: r.key || undefined,
          seriesKey: r.key ? r.series : undefined,
          isStarred: false,
          charCount: [...fields.text.replace(/\s/g, '')].length,
          attachments: fields.attachments ? { notes: fields.attachments } : {},
          mixedAttachments: fields.mixed === '1',
        },
      });
  }
  for (const d of docs) {
    if (!used.has(d.id)) continue;
    const prior = previous.find((m) => m.kind === 'DOCUMENT' && m.docId === d.id);
    if (
      prior &&
      prior.sourceState === 'CURRENT' &&
      prior.sourceHash === d.digest &&
      prior.title === d.title &&
      sameMap(d, prior)
    )
      continue;
    changes.push({
      table: 'projectMaterials',
      row: {
        ...meta,
        id: prior?.id || uuid(),
        docId: d.id,
        kind: 'DOCUMENT',
        originKey: digest([setId, d.id, 'DOCUMENT']),
        sourceHash: d.digest,
        mapping: d.mapping,
        createdAt: prior?.createdAt || now,
        revision: (prior?.revision || 0) + 1,
        title: d.title,
        text: '',
        baseFields: {},
        localFields: {},
        restricted: true,
        locators: { start: 1, end: 1, heading: '' },
      },
    });
  }
  if (!used.size && !counts.MISSING) throw Error('请至少选择一项有效资料');
  if (changes.length)
    changes.push({ table: 'importBatches', row: { ...base, id: batchId, sourceSetId: setId, counts } });
  return { changes, counts, used };
}
