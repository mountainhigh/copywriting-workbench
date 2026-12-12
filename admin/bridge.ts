export interface IssuedRecord {
  id: string;
  device: string;
  issuedAt: number;
  expiresAt: number | null;
  note?: string;
  code?: string;
}

export interface IssuerState {
  directory: string;
  defaultDirectory: string;
  publicKey: string;
  fingerprint: string;
  records: IssuedRecord[];
  error?: string;
}

export interface AdminAPI {
  status(): Promise<IssuerState>;
  selectDirectory(): Promise<IssuerState>;
  createKeys(): Promise<IssuerState>;
  issue(device: string, term: string, note: string): Promise<IssuedRecord>;
  copy(text: string): Promise<void>;
  exportRecords(ids: string[]): Promise<boolean>;
}

declare global {
  interface Window { adminAPI: AdminAPI }
}
