import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopAPI } from '../src/types/desktop';

const api: DesktopAPI = {
  isMac: process.platform === 'darwin',
  creativeTask: (req) => ipcRenderer.invoke('creative:task', req),
  setWorkspace: (mode) => ipcRenderer.invoke('creative:scope', mode),
  searchStatus: () => ipcRenderer.invoke('search:status'),
  saveSearchKey: () => ipcRenderer.invoke('search:save'),
  openSource: (url) => ipcRenderer.invoke('source:open', url),
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  getDeviceCode: () => ipcRenderer.invoke('license:device-code'),
  activate: (code) => ipcRenderer.invoke('license:activate', code),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  testConnection: () => ipcRenderer.invoke('settings:test-connection'),
  clearCache: () => ipcRenderer.invoke('settings:clear-cache'),
  openGatewayPage: (page) => ipcRenderer.invoke('gateway:open-page', page),
  pickDocument: () => ipcRenderer.invoke('document:pick'),
  readDocument: (input) => ipcRenderer.invoke('document:read', input),
  previewKnowledge: (document, mode) =>
    ipcRenderer.invoke('knowledge:preview', document, mode),
  saveKnowledge: (document, mode) =>
    ipcRenderer.invoke('knowledge:save', document, mode),
  removeKnowledge: (id) => ipcRenderer.invoke('knowledge:remove', id),
  savePreference: (id, text) =>
    ipcRenderer.invoke('knowledge:preference', id, text),
  createSession: (scope) => ipcRenderer.invoke('session:create', scope),
  removeSession: (id) => ipcRenderer.invoke('session:remove', id),
  generate: (request) => ipcRenderer.invoke('generation:start', request),
  cancelGeneration: (requestId) =>
    ipcRenderer.invoke('generation:cancel', requestId),
  onChunk: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      id: string,
      text: string,
    ) => callback(id, text);
    ipcRenderer.on('generation:chunk', listener);
    return () => ipcRenderer.removeListener('generation:chunk', listener);
  },
  onLicenseStatus: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: Parameters<typeof callback>[0],
    ) => callback(status);
    ipcRenderer.on('license:changed', listener);
    return () => ipcRenderer.removeListener('license:changed', listener);
  },
  onNewInspiration: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('inspiration:new', listener);
    return () => ipcRenderer.removeListener('inspiration:new', listener);
  },
  copy: (text) => ipcRenderer.invoke('clipboard:copy', text),
  exportFile: (name, text, format) =>
    ipcRenderer.invoke('file:export', name, text, format),
};

contextBridge.exposeInMainWorld('electronAPI', api);
