export type DirectoryKind =
  | 'PROFILE'
  | 'RULE'
  | 'METHOD'
  | 'CASE'
  | 'WORK'
  | 'TOPIC'
  | 'OPERATIONS'
  | 'REFERENCE';
export type MappingKind = DirectoryKind | 'AUTO' | 'PROGRESS' | 'IGNORE';
export type Fields = Record<string, string>;
export type Mapping = {
  kind: MappingKind;
  start?: number;
  end?: number;
  dataset?: string;
  series?: string;
  number?: string;
  title?: string;
  keyColumn?: string;
  titleColumn?: string;
  angleColumn?: string;
  eventColumn?: string;
  keyDelimiter?: string;
  eventDelimiter?: string;
  titleDelimiter?: string;
  peopleDelimiter?: string;
  boldTitle?: boolean;
  attachmentHeading?: string;
  metadata?: boolean;
  mixed?: boolean;
  statusColumn?: string;
  statusValues?: string;
};
export type Locator = { start: number; end: number; heading: string };
export type ParsedRow = {
  kind: DirectoryKind | 'PROGRESS';
  key: string;
  series: string;
  dataset: string;
  fields: Fields;
  locators: Locator;
  restricted: boolean;
  raw: string;
  fileId: string;
  docId: string;
  keyless?: boolean;
  progressDocId?: string;
};
export interface DirectoryMaterial {
  id: string;
  workspaceId: string;
  entityMode: 'PERSONAL';
  createdAt: number;
  updatedAt: number;
  revision: number;
  kind: DirectoryKind | 'DOCUMENT';
  title: string;
  text: string;
  sourceSetId: string;
  docId: string;
  sourceHash: string;
  originKey: string;
  targetId?: string;
  locators: Locator;
  visibility: 'LOCAL';
  reviewState: string;
  sourceState: 'CURRENT' | 'MISSING' | 'DETACHED' | 'CHANGED';
  restricted: boolean;
  baseFields: Fields;
  localFields: Fields;
  candidate?: Fields;
  batchId: string;
  previous?: { revision: number; fields: Fields; reason: string }[];
  dataset?: string;
  series?: string;
  mapping?: Mapping[];
  progressDocId?: string;
  keyless?: boolean;
}
export type FileInfo = {
  id: string;
  label: string;
  size: number;
  navigation: boolean;
  docId?: string;
  mapping?: Mapping[];
};
export type PriorDoc = { id: string; title: string; hash: string; mapping: Mapping[] };
export type SourceSet = { id: string; updatedAt: number; docs: PriorDoc[] };
export type Scan = {
  handle: string;
  name: string;
  files: FileInfo[];
  skipped: string[];
  complete: boolean;
  sourceSetId?: string;
  missing: PriorDoc[];
};
export type DirectoryStatus = {
  name?: string;
  id?: string;
  updatedAt?: number;
  sets: SourceSet[];
  batches: { createdAt: number; counts: Record<string, number> }[];
};
export type Selection = { id: string; docId?: string; maps: Mapping[] };
export type DirectoryRequest =
  | { action: 'status' | 'cancel' | 'progress' | 'pick' | 'refresh' }
  | { action: 'inspect'; handle: string; id: string }
  | { action: 'preview'; handle: string; setId?: string; files: Selection[] }
  | { action: 'page'; previewId: string; offset: number; filter?: string }
  | {
      action: 'commit';
      previewId: string;
      digest: string;
      opId: string;
      skip: string[];
      candidates?: Record<string, { choice: 'LOCAL' | 'SOURCE'; reason: string }>;
      resolutions: Record<string, Record<string, 'LOCAL' | 'SOURCE'>>;
    }
  | { action: 'detach'; id: string; updatedAt: number; opId: string };
export type DiffStatus =
  | 'NEW'
  | 'SAME'
  | 'UPDATE'
  | 'CANDIDATE'
  | 'CONFLICT'
  | 'MISSING'
  | 'INVALID'
  | 'RESTORE';
export type DiffView = {
  id: string;
  status: DiffStatus;
  title: string;
  kind: ParsedRow['kind'] | 'DOCUMENT';
  file: string;
  line: number;
  changes: string[];
  conflicts: string[];
  old: Fields;
  local: Fields;
  incoming: Fields;
  message?: string;
  restricted: boolean;
};
export type PreviewPage = {
  id: string;
  digest: string;
  counts: Record<string, number>;
  rows: DiffView[];
  total: number;
};
