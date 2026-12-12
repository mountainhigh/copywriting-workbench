// Store Electron accelerators consistently even when the Mac input uses native names.
export function normalizeShortcut(value: string, mac: boolean): string {
  if (value.length > 80) throw Error('快捷键格式无效');
  const aliases: Record<string, string> = {
    Option: 'Alt', Opt: 'Alt', Cmd: 'Command', Ctrl: 'Control', CmdOrCtrl: 'CommandOrControl',
  };
  const parts = value.split('+').map(part => part.trim());
  const key = parts.pop()?.toUpperCase();
  const modifiers = parts.map(part => mac ? aliases[part] ?? part : part);
  const allowed = ['Alt', 'Control', 'CommandOrControl', 'Super', 'Shift'];
  if (mac) allowed.push('Command');
  const physical = modifiers.map(part =>
    part === 'CommandOrControl' ? (mac ? 'Command' : 'Control') :
    part === 'Super' && mac ? 'Command' : part);
  if (!key || !/^[A-Z0-9]$/.test(key) || !modifiers.length ||
      modifiers.some(part => !allowed.includes(part)) || new Set(physical).size !== modifiers.length)
    throw Error('快捷键格式无效');
  return [...modifiers, key].join('+');
}

export function displayShortcut(value: string, mac: boolean): string {
  return mac ? value.split('+').map(part => part === 'Alt' ? 'Option' :
    part === 'CommandOrControl' || part === 'Super' ? 'Command' : part).join('+') : value;
}
