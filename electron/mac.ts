import { Menu } from 'electron';

export function installMacMenu() {
  // The Edit roles also provide Cmd+C/V in sandboxed text fields.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: '编辑', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: '窗口', submenu: [
      { role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' },
      { type: 'separator' }, { role: 'close' }, { role: 'front' },
    ] },
  ]));
}
