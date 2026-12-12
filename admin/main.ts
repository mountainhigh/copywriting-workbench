import { installMacMenu } from '../electron/mac';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initKeys, inspectKeys, issueLicense, listIssued, recordsToCsv } from '../tools/license-admin/signing.mjs';
import type { IssuerState } from './bridge';

const page = resolve(__dirname, '../dist-admin/index.html');
const pageURL = pathToFileURL(page).href;
let window: BrowserWindow;
let directory = '';

app.setName('CopywritingWorkbenchAdmin');
const defaultDirectory = () => join(app.getPath('userData'), 'issuer');
const settingsPath = () => join(app.getPath('userData'), 'admin-settings.json');

function issuerState(): IssuerState {
  const state: IssuerState = { directory, defaultDirectory: defaultDirectory(), publicKey: '', fingerprint: '', records: [] };
  try {
    state.publicKey = inspectKeys(directory);
    state.fingerprint = createHash('sha256').update(readFileSync(state.publicKey)).digest('hex').slice(0, 16);
  } catch (error) {
    if (existsSync(join(directory, 'public.pem')) || existsSync(join(directory, 'private.pem'))) {
      state.error = error instanceof Error ? error.message : '无法读取密钥。';
    }
  }
  try {
    state.records = listIssued(directory);
  } catch {
    state.error = '发码台账无法读取，请检查文件。';
  }
  return state;
}

function register(channel: string, handler: (...args: unknown[]) => unknown) {
  ipcMain.handle('admin:' + channel, (event, ...args) => {
    const frame = event.senderFrame;
    if (event.sender !== window.webContents || frame !== window.webContents.mainFrame || frame.url !== pageURL) {
      throw Error('请求来源无效。');
    }
    return handler(...args);
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1120, height: 796, minWidth: 880, minHeight: 650, show: false,
    title: '文案工作台 · 授权管理', backgroundColor: '#f1f5f9', icon: join(__dirname, 'logo.png'),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.once('ready-to-show', () => window.show());
  void window.loadFile(page);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const showAdmin = () => {
    if (!window || window.isDestroyed()) return;
    if (process.platform === 'darwin') app.show();
    window.show();
    if (window?.isMinimized()) window.restore();
    window.focus();
  };
  app.on('second-instance', showAdmin);
  app.on('activate', showAdmin);
  void app.whenReady().then(() => {
    if (process.platform === 'darwin') installMacMenu();
    else Menu.setApplicationMenu(null);
    directory = defaultDirectory();
    try {
      const stored = JSON.parse(readFileSync(settingsPath(), 'utf8'));
      if (typeof stored.directory === 'string' && existsSync(stored.directory)) directory = stored.directory;
    } catch {
      // A fresh profile starts with its own issuer directory.
    }

    register('status', issuerState);
    register('selectDirectory', async () => {
      const result = await dialog.showOpenDialog(window, {
        title: '选择管理员密钥目录', defaultPath: existsSync(directory) ? directory : app.getPath('userData'),
        properties: ['openDirectory', 'createDirectory']
      });
      if (!result.canceled && result.filePaths[0]) {
        directory = result.filePaths[0];
        writeFileSync(settingsPath(), JSON.stringify({ directory }), { flush: true });
      }
      return issuerState();
    });
    register('createKeys', () => {
      initKeys(directory);
      return issuerState();
    });
    register('issue', (device, term, note) => {
      if (typeof device !== 'string' || typeof term !== 'string' || typeof note !== 'string') throw Error('发码参数无效。');
      listIssued(directory);
      return issueLicense(directory, device.trim(), term, note);
    });
    register('copy', text => {
      if (typeof text !== 'string' || text.length > 8192) throw Error('复制内容无效。');
      clipboard.writeText(text);
    });
    register('export', async ids => {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string') || ids.length > 100_000) throw Error('授权记录筛选无效。');
      const selected = new Set(ids);
      const records = listIssued(directory).filter(record => selected.has(record.id));
      if (!records.length) return false;
      const result = await dialog.showSaveDialog(window, {
        title: '导出授权记录', defaultPath: '授权记录.csv', filters: [{ name: 'CSV 表格', extensions: ['csv'] }]
      });
      if (result.canceled || !result.filePath) return false;
      writeFileSync(result.filePath, recordsToCsv(records), 'utf8');
      return true;
    });
    createWindow();
  });
}
app.on('window-all-closed', () => app.quit());
