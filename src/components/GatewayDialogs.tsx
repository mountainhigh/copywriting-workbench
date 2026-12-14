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
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  Settings2,
  X,
} from 'lucide-react';
import { ENTERPRISE_CONSULTATION_TEXT, isGatewayKey } from '../core/config';
import type { ModelSettings } from '../types/desktop';

type Endpoint = Pick<ModelSettings, 'apiBaseUrl' | 'modelName'>;

export function SetupSteps({ activated, connected = false }: { activated: boolean; connected?: boolean }) {
  return (
    <ol className="setup-steps" aria-label="工作台上手步骤">
      <li className={activated ? 'setup-complete' : ''} aria-current={!activated ? 'step' : undefined}>
        {activated ? <CheckCircle2 size={16} aria-label="已完成" /> : <span aria-hidden>①</span>}
        离线授权激活
      </li>
      <li className={connected ? 'setup-complete' : ''} aria-current={activated && !connected ? 'step' : undefined}>
        {connected ? <CheckCircle2 size={16} aria-label="已完成" /> : <span aria-hidden>②</span>}
        配置模型并测试连接
      </li>
    </ol>
  );
}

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
  savedKey,
  onSave,
  onTest,
  onComplete,
  onRegister,
  onDemo,
  close,
}: {
  settings: Endpoint;
  replacement: boolean;
  savedKey: boolean;
  onSave: (key: string, endpoint: Endpoint) => Promise<void>;
  onTest: () => Promise<void>;
  onComplete: () => void;
  onRegister: () => void;
  onDemo: () => void;
  close?: () => void;
}) {
  const [key, setKey] = useState('');
  const [endpoint, setEndpoint] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!connected) return;
    const timer = window.setTimeout(onComplete, 500);
    return () => clearTimeout(timer);
  }, [connected, onComplete]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = key.trim();
    const retry = !value && savedKey;
    if (!retry && !isGatewayKey(value)) {
      setError('API Key 无效或未填写。请完整粘贴 sk- 开头的 Key，检查是否多粘贴了空格。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (retry) await onTest();
      else await onSave(value, endpoint);
      setKey('');
      setConnected(true);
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
        {replacement ? '更换 API Key' : '连接模型服务'}
      </h2>
      {!replacement && <SetupSteps activated connected={connected} />}
      <p className="gateway-intro">
        {savedKey && !replacement ? '可以重新测试已保存的 Key，也可以填入新 Key。' : '粘贴模型 API Key，然后测试连接。'}
      </p>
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
        />
        {error && (
          <p className="gateway-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="primary-button gateway-main-action"
          disabled={busy || connected}
        >
          {connected ? '连接成功' : busy ? '正在测试连接…' : '一键测通'}
        </button>
        <button type="button" className="gateway-link" onClick={onRegister}>
          前往官网获取 API Key <ArrowUpRight size={14} />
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
