import { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { currentScope, projectName, type Project } from '../core/project';

export function ProjectPicker({
  switchTo,
  readOnly,
}: {
  switchTo: (id: string) => Promise<void>;
  readOnly: boolean;
}) {
  const api = window.electronAPI!;
  const [list, setList] = useState<Project[]>([]);
  const [edit, setEdit] = useState<'create' | 'rename'>();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = list.find((x) => x.id === currentScope().workspaceId);
  useEffect(() => {
    void api
      .projects({ action: 'list' })
      .then(setList)
      .catch(() => setError('项目列表暂不可用'));
  }, []);
  const select = (id: string) => {
    if (id === 'create' || id === 'rename') {
      setValue(id === 'create' ? '' : (selected?.displayName ?? ''));
      setEdit(id);
      setError('');
    } else void switchTo(id);
  };
  return (
    <>
      <label className="project-picker" title={selected?.displayName}>
        <FolderOpen size={15} />
        <select
          aria-label="当前个人项目"
          value={selected?.id ?? ''}
          onChange={(e) => select(e.target.value)}
        >
          {!selected && <option value="">读取项目…</option>}
          {list
            .filter((p) => p.entityMode === 'PERSONAL')
            .sort((a, b) => a.createdAt - b.createdAt)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          {!readOnly && (
            <optgroup label="项目管理">
              <option value="create">＋ 新建个人项目</option>
              <option value="rename">重命名当前项目</option>
            </optgroup>
          )}
        </select>
      </label>
      {edit && (
        <div
          className="project-shade"
          onKeyDown={(e) => {
            if (!busy && e.key === 'Escape') setEdit(undefined);
          }}
        >
          <form
            role="dialog"
            aria-label="项目名称"
            className="project-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !selected) return;
              setBusy(true);
              try {
                const name = projectName(value).displayName;
                const next = await api.projects({
                  action: edit,
                  name,
                  opId: crypto.randomUUID(),
                  ...(edit === 'rename' ? { id: selected.id, revision: selected.revision } : {}),
                });
                setList(next);
                setEdit(undefined);
                if (edit === 'create')
                  await switchTo(
                    next.find((x) => x.displayName === name && x.entityMode === 'PERSONAL')!.id,
                  );
              } catch (err) {
                setError((err as Error).message.split('Error: ').pop()!);
              } finally {
                setBusy(false);
              }
            }}
          >
            <button
              className="icon-button"
              type="button"
              aria-label="关闭"
              disabled={busy}
              onClick={() => setEdit(undefined)}
            >
              <X size={16} />
            </button>
            <h2>{edit === 'create' ? '新建个人项目' : '重命名当前项目'}</h2>
            <p>
              {edit === 'create'
                ? '项目有独立的档案、选题、作品和创作规则。新项目从空白开始。'
                : '已有资料与关联保持不变。'}
            </p>
            <label>
              项目名称
              <input
                autoFocus
                required
                value={value}
                maxLength={32}
                placeholder="输入账号或栏目名"
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary-button" disabled={busy || !value.trim()} type="submit">
              {edit === 'create' ? '创建并切换' : '保存名称'}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
