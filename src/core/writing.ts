import {
  stages,
  outputs,
  checks,
  platforms,
  claimTypes,
  profileFields,
  type Template,
  type Opening,
  type Working,
  type Definition,
  type Work,
  type Duplicate,
  type Platform,
  type Field,
  type Rule,
  type Use,
} from '../types/writing';

export function ensure(value: unknown, message = '字段无效，请重新检查'): asserts value {
  if (!value) throw Error(message);
}
export function shape(x: any, keys: string) {
  const names = keys ? keys.split(' ') : [];
  ensure(
    x &&
      typeof x === 'object' &&
      !Array.isArray(x) &&
      Object.keys(x).length === names.length &&
      names.every((k) => Object.hasOwn(x, k)),
    '内容结构不匹配，请检查或重试',
  );
}
export function string(x: unknown, max = 2000, empty = false): asserts x is string {
  ensure(typeof x === 'string' && Array.from(x).length <= max && (empty || x.trim()), '文字为空或过长');
}
function integer(x: number, min: number, max: number) {
  ensure(Number.isSafeInteger(x) && x >= min && x <= max, '数值超出有效范围');
}
export function list(x: unknown, max: number): asserts x is string[] {
  ensure(Array.isArray(x) && x.length <= max && new Set(x).size === x.length, '条目过多或重复');
  x.forEach((i) => string(i, 128));
}
export const lengthOf = (s: string, method = 'NON_WHITESPACE') =>
  Array.from(s).filter((c) => (method === 'HAN' ? /\p{Unified_Ideograph}/u.test(c) : !/\s/u.test(c)))
    .length;
export function duration(count: number, speed?: [number, number] | null) {
  return speed ? [Math.round((60 * count) / speed[1]), Math.round((60 * count) / speed[0])] : null;
}
export const basicTemplate = (platform: Platform = 'VIDEO'): Template => ({
  platform,
  count: null,
  opening: { candidates: 1, requiredMechanisms: [], allowUserChoice: true, rubric: null },
  evidence: { requireKeyClaims: false },
  checks: ['manualReview'],
  output: ['body'],
});
export function emptyWriting(): Working {
  return {
    title: '',
    body: '',
    brief: '',
    structure: '',
    voice: '',
    series: '',
    workNo: '',
    templateId: '',
    platform: 'VIDEO',
    delivery: 'FULL',
    readTitle: false,
    topicIds: [],
    planId: '',
    materialIds: [],
    strategyIds: [],
    sourceIds: [],
    openings: [],
    chosen: -1,
    supplied: false,
    claims: [],
    attachments: {},
    signature: '',
  };
}
export function emptyDefinition(): Definition {
  return {
    kind: 'PROFILE',
    name: '',
    message: '',
    avoid: '',
    stages: [],
    platform: 'ALL',
    templateId: '',
    constraint: 'PROMPT',
    sourceId: '',
    excerpt: '',
    field: 'identity',
    template: null,
  };
}
export function validateTemplate(t: Template) {
  shape(t, 'platform count opening evidence checks output');
  ensure(Object.hasOwn(platforms, t.platform));
  list(t.output, 8);
  ensure(
    t.output.includes('body') && t.output.every((k) => Object.hasOwn(outputs, k)),
    '请选择包含正文的有效交付栏位',
  );
  list(t.checks, 4);
  ensure(t.checks.every((k) => Object.hasOwn(checks, k)));
  shape(t.evidence, 'requireKeyClaims');
  ensure(typeof t.evidence.requireKeyClaims === 'boolean');
  if (t.count !== null) {
    const c = t.count;
    shape(c, 'method min max hard speed');
    ensure(
      t.platform === 'VIDEO' &&
        ['NON_WHITESPACE', 'HAN'].includes(c.method) &&
        typeof c.hard === 'boolean',
    );
    integer(c.min, 100, 5000);
    integer(c.max, c.min, 5000);
    if (c.speed !== null) {
      ensure(Array.isArray(c.speed) && c.speed.length === 2);
      integer(c.speed[0], 1, 3000);
      integer(c.speed[1], c.speed[0], 3000);
    }
  }
  const o = t.opening;
  shape(o, 'candidates requiredMechanisms allowUserChoice rubric');
  integer(o.candidates, 1, 5);
  list(o.requiredMechanisms, o.candidates);
  ensure(typeof o.allowUserChoice === 'boolean');
  if (o.rubric !== null) {
    const r = o.rubric;
    shape(r, 'dimensions totalMin caps');
    ensure(
      Array.isArray(r.dimensions) &&
        r.dimensions.length > 0 &&
        r.dimensions.length <= 8 &&
        Array.isArray(r.caps),
    );
    list(
      r.dimensions.map((d) => d.id),
      8,
    );
    let max = 0;
    for (const d of r.dimensions) {
      shape(d, 'id label min max');
      string(d.label, 50);
      integer(d.min, 0, 10);
      integer(d.max, d.min, 10);
      max += d.max;
    }
    integer(r.totalMin, 0, max);
    list(
      r.caps.map((c) => c.dimension),
      8,
    );
    for (const cap of r.caps) {
      shape(cap, 'condition dimension max');
      const d = r.dimensions.find((x) => x.id === cap.dimension);
      ensure(cap.condition === 'UNRESOLVED_KEY_CLAIM' && d);
      integer(cap.max, 0, d.max);
    }
  }
}
export function validateDefinition(d: Definition) {
  shape(d, Object.keys(emptyDefinition()).join(' '));
  ensure(
    ['PROFILE', 'RULE', 'TEMPLATE', 'METHOD'].includes(d.kind) && Object.hasOwn(profileFields, d.field),
  );
  string(d.name, 100);
  string(d.message, 4000, d.kind === 'TEMPLATE');
  string(d.avoid, 2000, true);
  string(d.templateId, 128, true);
  string(d.sourceId, 128, true);
  string(d.excerpt, 8000, true);
  ensure(d.sourceId ? d.excerpt.trim() : !d.excerpt);
  list(d.stages, 5);
  ensure(
    d.stages.every((k) => Object.hasOwn(stages, k)) &&
      (d.platform === 'ALL' || Object.hasOwn(platforms, d.platform)),
  );
  ensure(['PROMPT', 'HUMAN', 'REQUIRED', 'FORBID'].includes(d.constraint));
  if (d.kind === 'RULE') ensure(d.stages.length, '正式规则至少选一个适用阶段');
  if (d.kind === 'TEMPLATE') {
    ensure(d.template);
    validateTemplate(d.template);
  } else ensure(d.template === null);
}
export function validateOpening(rows: Opening[], t: Template, supplied: boolean, partial = false) {
  const { candidates, allowUserChoice, requiredMechanisms, rubric } = t.opening;
  ensure(Array.isArray(rows) && rows.length <= 5 && (!supplied || allowUserChoice));
  if (!partial) {
    ensure(rows.length === (supplied ? 1 : candidates), '开篇数量不符合模板');
    list(
      rows.map((c) => c.mechanism.trim()),
      5,
    );
    if (!supplied)
      ensure(
        requiredMechanisms.every((m) => rows.some((r) => r.mechanism === m)),
        '缺少必选开篇机制',
      );
  }
  for (const o of rows) {
    shape(o, 'text mechanism bridge risk scores');
    string(o.text, 2000, partial);
    string(o.mechanism, 80, partial);
    string(o.bridge, 1000, true);
    string(o.risk, 1000, true);
    ensure(
      Array.isArray(o.scores) && o.scores.length === (rubric?.dimensions.length ?? 0),
      '评分维度不符',
    );
    list(
      o.scores.map((s) => s.id),
      8,
    );
    for (const s of o.scores) {
      shape(s, 'id score reason');
      const d = rubric?.dimensions.find((x) => x.id === s.id);
      ensure(d, '无效评分维度');
      string(s.reason, 500, partial);
      integer(s.score, 0, d.max);
    }
  }
}
export function grade(o: Opening, t: Template, unresolved: boolean) {
  const r = t.opening.rubric;
  if (!r) return null;
  let total = 0,
    pass = true;
  const scores = r.dimensions.map((d) => {
    const s = o.scores.find((v) => v.id === d.id);
    const cap = unresolved ? r.caps.find((c) => c.dimension === d.id) : undefined;
    const value = Math.min(s?.score ?? 0, cap?.max ?? d.max);
    total += value;
    if (!s || value < d.min) pass = false;
    return { id: d.id, value };
  });
  return { scores, total, pass: pass && total >= r.totalMin };
}
export function validateWriting(w: Working, t: Template) {
  shape(w, Object.keys(emptyWriting()).join(' '));
  ensure(
    w.platform === t.platform &&
      ['PLAN', 'BODY', 'FULL'].includes(w.delivery) &&
      typeof w.readTitle === 'boolean' &&
      typeof w.supplied === 'boolean',
  );
  string(w.title, 300, true);
  string(w.brief, 16000, true);
  string(w.body, 50000, true);
  for (const s of [w.voice, w.structure, w.signature]) string(s, 1000, true);
  for (const s of [w.series, w.workNo, w.templateId, w.planId]) string(s, 128, true);
  list(w.topicIds, 30);
  list(w.materialIds, 7);
  list(w.sourceIds, 5);
  list(w.strategyIds, 2);
  ensure(w.attachments && typeof w.attachments === 'object' && !Array.isArray(w.attachments));
  for (const [key, value] of Object.entries(w.attachments)) {
    ensure(key !== 'body' && key !== 'title' && t.output.includes(key as Field));
    string(value, 8000, true);
  }
  validateOpening(w.openings, t, w.supplied, true);
  integer(w.chosen, -1, w.openings.length - 1);
  ensure(Array.isArray(w.claims) && w.claims.length <= 80);
  for (const c of w.claims) {
    shape(c, 'text kind refIds note key');
    string(c.text, 2000, true);
    string(c.note, 1500, true);
    list(c.refIds, 5);
    ensure(
      claimTypes.includes(c.kind) &&
        typeof c.key === 'boolean' &&
        c.refIds.every((id) => [...w.sourceIds, ...w.materialIds].includes(id)),
      '论断引用无效',
    );
  }
}

export function applicable(r: Rule, w: Working, use?: Use) {
  return (
    (r.platform === 'ALL' || r.platform === w.platform) &&
    (!r.templateId || r.templateId === w.templateId) &&
    (!use || r.stages.includes(use))
  );
}
export function conflicts(rules: Rule[]) {
  const problems: string[] = [];
  for (const r of rules.filter((x) => x.constraint === 'FORBID')) {
    for (const other of rules.filter((x) => x.constraint === 'REQUIRED')) {
      if (other.message.includes(r.message) && other.stages.some((s) => r.stages.includes(s)))
        problems.push('正式规则冲突，请修订「' + other.name + '」与「' + r.name + '」');
    }
  }
  return problems;
}
export function spoken(w: Working) {
  return (w.readTitle ? w.title : '') + w.body;
}
export function localChecks(w: Working, t: Template, rules: Rule[], verified: boolean[]) {
  const errors = conflicts(rules),
    warnings: string[] = [],
    required: string[] = ['人工审稿'];
  if (!w.body.trim() || w.delivery === 'PLAN') errors.push('定稿需要正文，请选择正文或完整稿包');
  for (const k of t.output)
    if (k !== 'body' && !(k === 'title' ? w.title : w.attachments[k])?.trim())
      errors.push('缺少交付项 · ' + outputs[k]);
  const n = lengthOf(spoken(w), t.count?.method);
  if (t.count && (n < t.count.min || n > t.count.max))
    (t.count.hard ? errors : warnings).push('正文篇幅偏离目标 · ' + n + ' 字');
  const unresolved =
    !w.claims.some((c) => c.key) ||
    w.claims.some((c, i) => c.key && (!verified[i] || !c.refIds.length || !c.text.trim()));
  if (t.evidence.requireKeyClaims && unresolved) errors.push('需提交并核实全部关键论断');
  if (w.claims.some((c, i) => !verified[i] || !c.text.trim()))
    warnings.push('存在待核论断，请谨慎表述');
  if (
    w.openings.length ||
    t.opening.candidates > 1 ||
    !t.opening.allowUserChoice ||
    t.opening.rubric ||
    t.opening.requiredMechanisms.length
  ) {
    try {
      validateOpening(w.openings, t, w.supplied);
      const o = w.openings[w.chosen];
      if (!o || !w.body.trimStart().startsWith(o.text)) errors.push('正文应以已选开篇起始');
      if (o && grade(o, t, unresolved)?.pass === false) errors.push('开篇评分未达到门槛');
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  for (const r of rules) {
    if (r.constraint === 'REQUIRED' && !w.body.includes(r.message))
      errors.push('正文需要包含 · ' + r.name);
    if (r.constraint === 'FORBID' && w.body.includes(r.message))
      errors.push('正文含禁止内容 · ' + r.name);
    if (r.constraint === 'HUMAN') required.push('规则 · ' + r.name + ' · ' + r.version);
  }
  for (const c of t.checks) if (c !== 'independentReview') required.push(checks[c]);
  return { errors, warnings, checks: [...new Set(required)] };
}

export function duplicates(w: Working, works: Work[], workId?: string): Duplicate[] {
  const hits: Duplicate[] = [];
  const normalized = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu, '');
  const line = normalized(w.body),
    codes = Array.from(line);
  const positions = new Map<string, number>();
  for (let i = 0; i <= codes.length - 16; i++) positions.set(codes.slice(i, i + 16).join(''), i);
  for (const item of works) {
    if (item.hidden || item.workId === workId) continue;
    const body = normalized(item.content);
    const note = (kind: string, fragment: string, left = 0, right = 0) =>
      hits.push({ id: item.id, title: item.title, kind, fragment, left, right });
    if (w.title.trim() && normalized(w.title) === normalized(item.title)) note('标题相同', w.title);
    if (line && line === body) {
      note('正文相同', codes.slice(0, 32).join(''));
      continue;
    }
    const ref = Array.from(body);
    const found = new Set<string>();
    for (let j = 0; j <= ref.length - 16; j++) {
      const piece = ref.slice(j, j + 16).join(''),
        i = positions.get(piece);
      if (i === undefined) continue;
      const kind = normalized(w.signature).includes(piece)
        ? '固定署名'
        : w.claims.some((c) => c.kind === '转述' && normalized(c.text).includes(piece))
          ? '引文'
          : i === 0
            ? '开头相同'
            : i + 16 === codes.length
              ? '结尾相同'
              : '连续 16 字相同';
      if (!found.has(kind)) {
        note(kind, piece, i, j);
        found.add(kind);
      }
    }
  }
  return hits;
}
export function markdown(work: Work) {
  const rows = [
    work.editorialState === 'FINAL' ? work.content : '【草稿 · 未定稿】\n\n' + work.content,
  ];
  for (const key of work.format?.output ?? ['title']) {
    if (key === 'body') continue;
    const value = key === 'title' ? work.title : work.attachments?.[key];
    if (value?.trim()) rows.push('## ' + outputs[key] + '\n\n' + value);
  }
  return rows.join('\n\n');
}
