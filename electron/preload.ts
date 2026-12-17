import { contextBridge, ipcRenderer } from 'electron';
import type { Scope } from '../src/core/project';
import type { DesktopAPI } from '../src/types/desktop';

let scope: Scope | undefined;
const invoke = async (channel: string, ...args: unknown[]) => {
  try {
    return await ipcRenderer.invoke(channel, scope, ...args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
  }
};
const api: DesktopAPI = {
  bootstrap: async (stage) => (scope = await invoke('project:bootstrap', stage)),
  projects: (input) => invoke('project:edit', input),
  directory: (input) => invoke('directory:action', { ...input, requestId: crypto.randomUUID() }),
  writing: (input) => invoke('writing:action', input),
  backup: (range) => invoke('project:backup', range),
  isMac: process.platform === 'darwin',
  creativeTask: (req) => invoke('creative:task', { ...req, scope }),
  setWorkspace: async (mode, id) => (scope = await invoke('creative:scope', mode, id)),
  searchStatus: () => invoke('search:status'),
  saveSearchKey: () => invoke('search:save'),
  saveTikHubKey: (key) => invoke('tikhub:save', key),
  openSource: (url) => invoke('source:open', url),
  getLicenseStatus: () => invoke('license:status'),
  getDeviceCode: () => invoke('license:device-code'),
  activate: (code) => invoke('license:activate', code),
  getSettings: () => invoke('settings:get'),
  saveSettings: (settings) => invoke('settings:save', settings),
  testConnection: () => invoke('settings:test-connection'),
  clearCache: () => invoke('settings:clear-cache'),
  openGatewayPage: (page) => invoke('gateway:open-page', page),
  pickDocument: () => invoke('document:pick'),
  readDocument: (input) => invoke('document:read', input),
  previewKnowledge: (document, mode) => invoke('knowledge:preview', document, mode),
  saveKnowledge: (document, mode) => invoke('knowledge:save', document, mode),
  removeKnowledge: (id) => invoke('knowledge:remove', id),
  savePreference: (id, text) => invoke('knowledge:preference', id, text),
  createSession: (scope) => invoke('session:create', scope),
  removeSession: (id) => invoke('session:remove', id),
  generate: (request) => invoke('generation:start', request),
  invalidateGenerationContext: () => invoke('generation:invalidate-context'),
  cancelGeneration: (requestId) => invoke('generation:cancel', requestId),
  onChunk: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, text: string) =>
      callback(id, text);
    ipcRenderer.on('generation:chunk', listener);
    return () => ipcRenderer.removeListener('generation:chunk', listener);
  },
  onLicenseStatus: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, status: Parameters<typeof callback>[0]) =>
      callback(status);
    ipcRenderer.on('license:changed', listener);
    return () => ipcRenderer.removeListener('license:changed', listener);
  },
  onNewInspiration: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('inspiration:new', listener);
    return () => ipcRenderer.removeListener('inspiration:new', listener);
  },
  copy: (text) => invoke('clipboard:copy', text),
  exportDraft: (id, updatedAt, format) => invoke('draft:export', id, updatedAt, format),
  exportFile: (name, text, format) => invoke('file:export', name, text, format),
};

contextBridge.exposeInMainWorld('electronAPI', api);
