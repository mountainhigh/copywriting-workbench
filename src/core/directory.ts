import type { DirectoryMaterial, Fields, Mapping, MappingKind, ParsedRow } from '../types/directory';

export const classifications: Record<MappingKind, string> = {
  AUTO: '识别选题与进度表',
  TOPIC: '选题明细',
  PROGRESS: '进度跟踪',
  WORK: '参考作品',
  PROFILE: '账号档案',
  RULE: '正式规则候选',
  METHOD: '实验方法',
  CASE: '研究案例',
  OPERATIONS: '运营参考',
  REFERENCE: '参考材料',
  IGNORE: '忽略',
};
const head = /^ {0,3}#{1,6}[ \t]+(.+)$/;
const clean = (text: string) =>
  text
    .normalize('NFC')
    .replace(/(\*\*|__|[\x60*])(.+?)\1/g, '$2')
    .trim();
const heading = (line: string) => clean(line.match(head)?.[1] ?? '');
export const normalizeText = (s: string) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

export function cells(line: string) {
  const trimmed = line.trim();
  const cols: string[] = [];
  let current = '',
    ticks = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (c === '\\' && i + 1 < trimmed.length) {
      const next = trimmed[++i];
      current += next === '|' ? '|' : c + next;
    } else if (c === '\x60') {
      let size = 1;
      while (trimmed[i + 1] === '\x60') {
        size++;
        i++;
      }
      ticks = ticks === size ? 0 : ticks || size;
      current += c.repeat(size);
    } else if (c === '|' && !ticks) {
      if (i > 0) cols.push(current.trim());
      current = '';
    } else current += c;
  }
  if (ticks) return [];
  if (current || !trimmed.endsWith('|')) cols.push(current.trim());
  return cols;
}

export type InputDocument = {
  fileId: string;
  docId: string;
  name: string;
  raw: string;
  maps: Mapping[];
};
export type ParseIssue = { fileId: string; line: number; message: string };
export function validateMapping(m: Mapping) {
  if (!m || typeof m !== 'object' || !Object.hasOwn(classifications, m.kind))
    throw Error('资料类型无效');
  for (const [k, v] of Object.entries(m)) {
    if (v === undefined) continue;
    if (['start', 'end'].includes(k)) {
      if (!Number.isSafeInteger(v) || Number(v) < 1) throw Error('行号应为正整数');
    } else if (['boldTitle', 'mixed', 'metadata'].includes(k)) {
      if (typeof v !== 'boolean') throw Error('映射选项无效');
    } else if (
      ![
        'kind',
        'dataset',
        'series',
        'number',
        'title',
        'keyColumn',
        'titleColumn',
        'angleColumn',
        'eventColumn',
        'keyDelimiter',
        'eventDelimiter',
        'titleDelimiter',
        'peopleDelimiter',
        'attachmentHeading',
        'statusColumn',
        'statusValues',
      ].includes(k) ||
      typeof v !== 'string' ||
      v.length > 500 ||
      /[\u0000-\u001f]/.test(v)
    )
      throw Error('映射字段无效');
  }
}

function projectFields(cols: string[], values: string[], m: Mapping, progress: boolean): Fields {
  function column(name: string | undefined, aliases: RegExp, required = false) {
    const indices = cols.flatMap((col, i) =>
      (name ? col === name.trim() : aliases.test(col)) ? [i] : [],
    );
    if (indices.length > 1) throw Error('多个表头同时匹配，请指定唯一列名');
    if (!indices.length && (name || required)) throw Error('缺少可识别的列，请指定表头');
    return indices.length ? values[indices[0]].trim() : '';
  }
  const key = column(m.keyColumn, /^(期号|题号|序号|编号|ID)(?:\s*[/／]|$)/i);
  const title = column(m.titleColumn, /^(标题|选题|主题|题目|选题名称|title)(?:\s*[/／]|$)/i, true);
  const keySep = m.keyDelimiter ?? ' / ';
  const titleSep = m.titleDelimiter ?? '；';
  const eventSep = m.eventDelimiter ?? '；';
  const pos = keySep ? key.indexOf(keySep) : -1;
  const fields: Fields = {
    externalNo: clean(pos < 0 ? key : key.slice(0, pos)),
    title: clean(title),
  };
  if (pos >= 0) fields.year = key.slice(pos + keySep.length).trim();
  if (
    (progress || m.keyColumn || cols.some((c) => /^(期号|题号|序号|编号|ID)(?:\s*[/／]|$)/i.test(c))) &&
    !fields.externalNo
  )
    throw Error('此行编号缺失，请复核');
  if (!progress && m.keyDelimiter && pos < 0) throw Error('无法按指定分隔符拆分编号');
  if (!progress) {
    const bold = title.match(/^\*\*(.+?)\*\*/);
    const boundary = titleSep ? title.indexOf(titleSep) : -1;
    if (m.boldTitle && !bold) throw Error('标题未找到粗体段');
    if ((bold && m.boldTitle !== false) || boundary >= 0) {
      if (bold && m.boldTitle !== false) fields.title = clean(bold[1]);
      else fields.title = clean(title.slice(0, boundary));
      const tail = title.slice(bold && m.boldTitle !== false ? bold[0].length : boundary).trim();
      const people = tail.startsWith(titleSep) ? tail.slice(titleSep.length) : tail;
      if (people.trim())
        fields.people = JSON.stringify(
          people
            .split(m.peopleDelimiter || '、')
            .map(clean)
            .filter(Boolean),
        );
    }
    const angle = column(m.angleColumn, /^(解说切入点|切入点|切入角度|角度|创作角度|angle)$/i);
    if (angle) fields.angle = angle;
    const event = column(m.eventColumn, /^(?:.*事件|出处|依据)(?:\s*[/／]|$)/);
    if (event) {
      const at = eventSep ? event.lastIndexOf(eventSep) : -1;
      if (m.eventDelimiter && at < 0) throw Error('事件与出处无法拆分，请复核');
      fields.event = at < 0 ? event : event.slice(0, at).trim();
      if (at >= 0) fields.reference = event.slice(at + eventSep.length).trim();
    }
  }
  if (!fields.title) throw Error('标题不能为空');
  if (m.statusColumn) {
    const value = column(m.statusColumn, /^$/, true);
    if (
      m.statusValues &&
      !m.statusValues
        .split(/[,，]/)
        .map((v) => v.trim())
        .includes(value)
    )
      throw Error('状态不在映射词表中');
    fields.sourceStatus = value;
  }
  // Preserve all columns independently, including empty cells. Do not promote fields to verified facts.
  fields[progress ? 'progress' : 'columns'] = JSON.stringify(cols.map((col, i) => [col, values[i]]));
  return fields;
}

export function parseDocument(doc: InputDocument) {
  const rows: ParsedRow[] = [],
    issues: ParseIssue[] = [];
  const lines = normalizeText(doc.raw).split('\n');
  const title = doc.name.replace(/\.[^.]*$/, '');
  const restricted =
    /(?:^|\n)\s*#{1,6}\s*(?:私有管理库|[^\n]*\bL\s*[123]\s*[-—:：])|BEGIN [\w ]*PRIVATE KEY|sk-[\w-]{12,}/i.test(
      doc.raw,
    );
  const issue = (i: number, message: string) =>
    issues.push({ fileId: doc.fileId, line: i + 1, message });
  const fenced = new Set<number>();
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i].match(/^\s{0,3}(\x60{3,}|~{3,})/)?.[1];
    if (fence || marker) fenced.add(i);
    if (!fence && marker) fence = marker;
    else if (marker?.startsWith(fence)) fence = '';
  }
  for (const m of doc.maps) {
    validateMapping(m);
    if (m.kind === 'IGNORE') continue;
    const from = (m.start ?? 1) - 1,
      to = m.end ?? lines.length;
    if (to > lines.length || from >= to) {
      issue(from, '章节范围无效');
      continue;
    }
    const series = m.series?.trim() || '',
      dataset = m.dataset?.trim() || 'default';
    const add = (
      kind: ParsedRow['kind'],
      key: string,
      fields: Fields,
      a: number,
      b: number,
      h: string,
      keyless = false,
    ) => {
      if (rows.length + issues.length >= 5000) throw Error('单次最多处理 5000 项，请缩小范围');
      rows.push({
        kind,
        key,
        series,
        dataset,
        fields,
        raw: lines.slice(a, b).join('\n'),
        fileId: doc.fileId,
        docId: doc.docId,
        locators: { start: a + 1, end: b, heading: h },
        restricted: restricted || kind === 'OPERATIONS' || kind === 'CASE',
        keyless,
      });
    };
    if (m.kind === 'TOPIC' || m.kind === 'PROGRESS' || m.kind === 'AUTO') {
      let h = '',
        found = false;
      for (let i = from; i < to - 1; i++) {
        if (fenced.has(i)) continue;
        if (heading(lines[i])) h = heading(lines[i]);
        if (!lines[i].includes('|')) continue;
        const divider = cells(lines[i + 1]);
        if (divider.length < 2 || !divider.every((s) => /^:?-{3,}:?$/.test(s))) continue;
        found = true;
        const cols = cells(lines[i]).map(clean);
        if (
          cols.length !== divider.length ||
          new Set(cols).size !== cols.length ||
          cols.some((s) => !s)
        ) {
          issue(i, '表头重复、空白或与分隔行错位');
          continue;
        }
        const progress =
          m.kind === 'PROGRESS' ||
          (m.kind === 'AUTO' &&
            cols.some((s) => /进度|发布|终审|完成|状态/.test(s)) &&
            !cols.some((s) => /切入|角度/.test(s)));
        i += 2;
        for (; i < to && lines[i].includes('|') && !fenced.has(i); i++) {
          if (heading(lines[i])) break;
          const values = cells(lines[i]);
          if (values.every((v, j) => v === cols[j]) && values.length === cols.length) {
            if (i + 1 < to && cells(lines[i + 1]).every((v) => /^:?-{3,}:?$/.test(v))) i++;
            continue;
          }
          if (
            i + 1 < to &&
            cells(lines[i + 1]).length > 1 &&
            cells(lines[i + 1]).every((v) => /^:?-{3,}:?$/.test(v))
          )
            break;
          if (values.length !== cols.length) {
            issue(i, '列数与表头不符');
            continue;
          }
          try {
            const fields = projectFields(cols, values, m, progress);
            add(
              progress ? 'PROGRESS' : 'TOPIC',
              fields.externalNo,
              fields,
              i,
              i + 1,
              h,
              !fields.externalNo,
            );
          } catch (e) {
            issue(i, (e as Error).message);
          }
        }
        i--;
      }
      if (!found) issue(from, '未识别 Markdown 表格，请选择正确的分类或行号');
      continue;
    }
    const bodyStart = from + (m.metadata ? 1 : 0);
    const raw = lines.slice(bodyStart, to);
    const endHeading = m.attachmentHeading?.trim();
    const at = endHeading
      ? raw.findIndex((line, i) => !fenced.has(bodyStart + i) && heading(line) === endHeading)
      : -1;
    if (endHeading && at < 0) {
      issue(from, '未找到指定的附件标题');
      continue;
    }
    const text = raw
      .slice(0, at < 0 ? undefined : at)
      .join('\n')
      .trim();
    if (!text) {
      issue(from, '未识别有效正文');
      continue;
    }
    const h = heading(raw[0]);
    const fields: Fields = { title: m.title?.trim() || h || title, text };
    if (m.number?.trim()) fields.externalNo = m.number.trim();
    if (m.metadata) fields.metadata = lines[from];
    if (at >= 0) {
      fields.attachments = raw.slice(at).join('\n');
      fields.mixed = m.mixed ? '1' : '0';
    }
    add(m.kind, fields.externalNo || '', fields, from, to, h, !fields.externalNo);
  }
  return { rows, issues };
}

export function combineTables(rows: ParsedRow[], issues: ParseIssue[]) {
  const groups = new Map<string, ParsedRow[]>();
  const result: ParsedRow[] = [];
  for (const row of rows) {
    if (!['TOPIC', 'PROGRESS'].includes(row.kind) || !row.key) {
      result.push(row);
      continue;
    }
    const key = JSON.stringify([row.dataset, row.series, row.key]);
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const detail = group.filter((x) => x.kind === 'TOPIC'),
      progress = group.filter((x) => x.kind === 'PROGRESS');
    if (
      detail.length !== 1 ||
      progress.length > 1 ||
      (progress.length && detail[0].fields.title !== progress[0].fields.title)
    ) {
      for (const r of group)
        issues.push({
          fileId: r.fileId,
          line: r.locators.start,
          message: !detail.length
            ? '进度行缺少对应明细，请同时选择选题表'
            : detail.length > 1 || progress.length > 1
              ? '同编号出现多次，请核对系列和数据集'
              : '同编号标题不同，暂不合并',
        });
      continue;
    }
    const item = detail[0];
    if (progress.length) {
      item.fields.progress = progress[0].fields.progress;
      item.progressDocId = progress[0].docId;
      item.restricted ||= progress[0].restricted;
    }
    result.push(item);
  }
  return result;
}

export function compareFields(base: Fields, local: Fields, incoming: Fields) {
  const merged: Fields = {},
    changes: string[] = [],
    conflicts: string[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(incoming)])) {
    const b = base[key],
      l = local[key],
      e = incoming[key];
    if (b !== e) changes.push(key);
    if (l !== b && e !== b && l !== e) conflicts.push(key);
    const value = l !== b ? l : e;
    if (value !== undefined) merged[key] = value;
  }
  return { merged, changes, conflicts };
}

export function activeFields(material: DirectoryMaterial, target?: Record<string, unknown>) {
  const f = { ...material.localFields };
  if (target) {
    if (typeof target.title === 'string') f.title = target.title;
    if (material.kind === 'TOPIC' && typeof target.angle === 'string' && (target.angle || 'angle' in f))
      f.angle = target.angle;
    if (material.kind === 'WORK' && typeof target.content === 'string') f.text = target.content;
  }
  return f;
}
