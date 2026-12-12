import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ArrowUpRight,
  Building2,
  KeyRound,
  LockKeyhole,
  Settings2,
  X,
} from 'lucide-react';
import { ENTERPRISE_CONSULTATION_TEXT, isGatewayKey } from '../core/config';
import type { ModelSettings } from '../types/desktop';

type Endpoint = Pick<ModelSettings, 'apiBaseUrl' | 'modelName'>;

export function GatewayDialog({
  id,
  children,
  close,
}: {
  id: string;
  children: ReactNode;
  close?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="gateway-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        close?.();
      }}
    >
      {close && (
        <button
          type="button"
          className="icon-button gateway-dialog-close"
          onClick={close}
          aria-label="关闭"
        >
          <X size={18} />
        </button>
      )}
      {children}
    </dialog>
  );
}

export function KeyOnboarding({
  settings,
  replacement,
  onSave,
  onRegister,
  onDemo,
  close,
}: {
  settings: Endpoint;
  replacement: boolean;
  onSave: (key: string, endpoint: Endpoint) => Promise<void>;
  onRegister: () => void;
  onDemo: () => void;
  close?: () => void;
}) {
  const [key, setKey] = useState('');
  const [endpoint, setEndpoint] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = key.trim();
    if (!isGatewayKey(value)) {
      setError('请输入 sk- 开头的专属通行 Key。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave(value, endpoint);
      setKey('');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : '保存 Key 失败，请重试。'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <GatewayDialog id="gateway-activation-title" close={close}>
      <div className="gateway-mark">
        <KeyRound size={23} />
      </div>
      <h2 id="gateway-activation-title">
        {replacement ? '更换 API Key' : '激活工作台'}
      </h2>
      <p className="gateway-intro">绑定通行 Key，连接你的模型服务。</p>
      <form
        className="gateway-key-form"
        onSubmit={(event) => void submit(event)}
      >
        <label className="sr-only" htmlFor="gateway-pass-key">
          专属通行 Key
        </label>
        <input
          id="gateway-pass-key"
          type="password"
          autoComplete="new-password"
          placeholder="粘贴您的专属通行 Key（与 WorkBuddy 共用，sk- 开头）"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          autoFocus
          required
        />
        {error && (
          <p className="gateway-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="primary-button gateway-main-action"
          disabled={busy}
        >
          {busy ? '正在绑定…' : replacement ? '保存新 Key' : '立即激活使用'}
        </button>
        <button type="button" className="gateway-link" onClick={onRegister}>
          还没 Key？30 秒前往官网领取 10 元试用额度 <ArrowUpRight size={14} />
        </button>
        <details className="gateway-advanced">
          <summary>高级设置（自定义网关地址与模型）</summary>
          <label>
            网关地址
            <input
              name="gatewayBaseUrl"
              type="url"
              value={endpoint.apiBaseUrl}
              onChange={(event) =>
                setEndpoint({ ...endpoint, apiBaseUrl: event.target.value })
              }
            />
          </label>
          <label>
            模型名称
            <input
              name="gatewayModel"
              value={endpoint.modelName}
              onChange={(event) =>
                setEndpoint({ ...endpoint, modelName: event.target.value })
              }
            />
          </label>
        </details>
      </form>
      {!replacement && (
        <footer className="gateway-dialog-footer">
          <button className="gateway-link gateway-demo-link" onClick={onDemo}>
            暂不填 Key，先进入本地演示体验模式
          </button>
        </footer>
      )}
    </GatewayDialog>
  );
}

export function TokenDialog({
  model,
  close,
  recharge,
  replaceKey,
  advanced,
}: {
  model: ModelSettings | null;
  close: () => void;
  recharge: () => void;
  replaceKey: () => void;
  advanced: () => void;
}) {
  const usage = model?.usage;
  const estimate = usage?.estimatedCny;
  const hasGaps = Boolean(usage?.missingUsageCount || usage?.unpricedCount);
  const overview =
    estimate != null
      ? new Intl.NumberFormat('zh-CN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 6,
        }).format(estimate)
      : usage?.requestCount
        ? '—'
        : '0.00';
  return (
    <GatewayDialog id="gateway-token-title" close={close}>
      <div className="gateway-mark">
        <KeyRound size={22} />
      </div>
      <h2 id="gateway-token-title">Token 余额与消耗</h2>
      <dl className="gateway-usage">
        <div>
          <dt>当前已绑定 Key</dt>
          <dd>
            <code>{model?.keyHint || '尚未绑定'}</code>
          </dd>
        </div>
        <div className="gateway-estimate">
          <dt>本机累计预估消耗</dt>
          <dd>
            {overview} <small>元</small>
          </dd>
        </div>
      </dl>
      <p className="gateway-intro">实际消耗和实时余额以官网控制台为准。</p>
      {usage && hasGaps && (
        <p className="gateway-rate-note">
          {usage.unpricedCount > 0
            ? `${usage.unpricedCount} 次请求缺少已确认单价。`
            : ''}
          {usage.missingUsageCount > 0
            ? `${usage.missingUsageCount} 次请求未返回用量。`
            : ''}
          {estimate != null ? '上方为可估算部分。' : '当前暂无可估算金额。'}
        </p>
      )}
      <button className="primary-button gateway-main-action" onClick={recharge}>
        前往官网查实时余额 / 扫码充值 <ArrowUpRight size={15} />
      </button>
      <div className="gateway-secondary-actions">
        <button className="outline-button" onClick={replaceKey}>
          <KeyRound size={14} />
          更换 API Key
        </button>
        <button className="outline-button" onClick={advanced}>
          <Settings2 size={14} />
          打开高级设置
        </button>
      </div>
    </GatewayDialog>
  );
}

export function EnterpriseEditionDialog({ close }: { close: () => void }) {
  return (
    <GatewayDialog id="enterprise-edition-title" close={close}>
      <div className="gateway-mark">
        <Building2 size={22} />
      </div>
      <h2 id="enterprise-edition-title">企业协同定制版</h2>
      <div className="enterprise-editions">
        <section>
          <h3>当前单机本地版</h3>
          <ul>
            <li>在一台设备上管理知识库与文稿</li>
            <li>按 L1 / L2 分区审核素材</li>
            <li>使用自行绑定的模型服务</li>
          </ul>
        </section>
        <section>
          <h3>
            <LockKeyhole size={14} /> 企业协同定制版
          </h3>
          <ul>
            <li>多员工共用企业知识库</li>
            <li>按人员角色隔离 L1 / L2 权限</li>
            <li>对接飞书、钉钉和 ERP</li>
            <li>支持私有化部署</li>
          </ul>
        </section>
      </div>
      <div className="enterprise-contact">
        <strong>预约 30 分钟企业 AI 落地体检</strong>
        <p>{ENTERPRISE_CONSULTATION_TEXT}</p>
      </div>
    </GatewayDialog>
  );
}
