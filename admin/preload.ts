import { contextBridge, ipcRenderer } from 'electron';
import type { AdminAPI } from './bridge';

const api: AdminAPI = {
  status: () => ipcRenderer.invoke('admin:status'),
  selectDirectory: () => ipcRenderer.invoke('admin:selectDirectory'),
  createKeys: () => ipcRenderer.invoke('admin:createKeys'),
  issue: (device, term, note) => ipcRenderer.invoke('admin:issue', device, term, note),
  copy: text => ipcRenderer.invoke('admin:copy', text),
  exportRecords: ids => ipcRenderer.invoke('admin:export', ids)
};
contextBridge.exposeInMainWorld('adminAPI', api);
