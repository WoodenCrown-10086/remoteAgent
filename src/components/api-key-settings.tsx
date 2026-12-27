'use client';

import { useEffect, useState } from 'react';
import { Eye, EyeOff, Check, KeyRound, Box, MessageCircle, Loader2, Trash2, Lock } from 'lucide-react';

export interface QQBotConfig {
  appId: string;
  appSecret: string;
  openid: string;
}

interface Props {
  apiKey: string;
  e2bApiKey: string;
  qqBot: QQBotConfig;
  onSave: (apiKey: string, e2bApiKey: string, qqBot: QQBotConfig) => void;
}

/**
 * 连接与密钥 · PRISM VEIL
 * 仅改造信息层级与表单视觉；绑定、保存、清除、密码显隐全部沿用原有逻辑。
 */
export default function ApiKeySettings({ apiKey, e2bApiKey, qqBot, onSave }: Props) {
  const [inputDeepseek, setInputDeepseek] = useState(apiKey);
  const [inputE2b, setInputE2b] = useState(e2bApiKey);
  const [inputQQAppId, setInputQQAppId] = useState(qqBot.appId);
  const [inputQQSecret, setInputQQSecret] = useState(qqBot.appSecret);
  const [inputQQOpenid, setInputQQOpenid] = useState(qqBot.openid);
  const [show, setShow] = useState(false);
  const [saved, setSaved] = useState(false);
  // QQ 机器人绑定（WebSocket 拿 openid）
  const [binding, setBinding] = useState(false);
  const [bindStatus, setBindStatus] = useState<string>('');
  const [bindError, setBindError] = useState('');

  const hasAnyKey = !!(apiKey || e2bApiKey || qqBot.appId || qqBot.appSecret);

  // props 变化时同步输入框（如从 localStorage 恢复后）
  useEffect(() => {
    setInputDeepseek(apiKey);
    setInputE2b(e2bApiKey);
    setInputQQAppId(qqBot.appId);
    setInputQQSecret(qqBot.appSecret);
    setInputQQOpenid(qqBot.openid);
  }, [apiKey, e2bApiKey, qqBot]);

  const handleSave = () => {
    onSave(inputDeepseek.trim(), inputE2b.trim(), {
      appId: inputQQAppId.trim(),
      appSecret: inputQQSecret.trim(),
      openid: inputQQOpenid.trim(),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 1200);
  };

  const handleClear = () => {
    setInputDeepseek('');
    setInputE2b('');
    setInputQQAppId('');
    setInputQQSecret('');
    setInputQQOpenid('');
    onSave('', '', { appId: '', appSecret: '', openid: '' });
  };

  // 绑定机器人：POST 请求内服务端建立 WebSocket 同步等待，直接返回 openid（适配 Railway 多实例）
  const handleBind = async () => {
    if (binding) return;
    setBinding(true);
    setBindError('');
    setBindStatus('正在连接 QQ 网关，请用 QQ 私聊机器人发一条消息…');

    const appId = inputQQAppId.trim();
    const appSecret = inputQQSecret.trim();

    try {
      const res = await fetch('/api/qqbot/bind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appId && appSecret ? { appId, appSecret } : {}),
      });
      const data = await res.json();
      if (res.ok && data.status === 'done' && data.openid) {
        setInputQQOpenid(data.openid);
        setBindStatus('已获取 openid，点击「保存」生效');
      } else {
        setBindError(data.error || '绑定失败');
        setBindStatus('');
      }
    } catch {
      setBindError('绑定请求失败（可能超时，请重试）');
      setBindStatus('');
    } finally {
      setBinding(false);
    }
  };

  return (
    <div className="v-form v-keys-form">
      <p className="v-keys-intro">
        填写你自己的 API Keys。仅保存在当前浏览器（localStorage），不会上传服务器或提交到 Git；
        留空则使用服务端环境变量。
      </p>

      {/* DeepSeek API Key */}
      <div className="v-field-group v-key-section">
        <div className="v-field-label-row">
          <label className="v-field-label" htmlFor="prism-deepseek-key">DeepSeek API Key</label>
          <span className="v-field-badge">模型推理</span>
        </div>
        <div className="v-input-wrap">
          <span className="v-input-lead" aria-hidden="true"><KeyRound size={14} /></span>
          <input
            id="prism-deepseek-key"
            type={show ? 'text' : 'password'}
            autoComplete="off"
            className="v-input v-input-password"
            maxLength={512}
            placeholder="sk-..."
            value={inputDeepseek}
            onChange={(e) => setInputDeepseek(e.target.value)}
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="v-input-toggle"
            title={show ? '隐藏密钥' : '显示密钥'}
            aria-label={show ? '隐藏密钥' : '显示密钥'}
          >
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <p className="v-field-hint">
          驱动 Agent 的规划、编码与总结。环境变量：<code>DEEPSEEK_API_KEY</code>。
        </p>
      </div>

      {/* E2B API Key */}
      <div className="v-field-group v-key-section">
        <div className="v-field-label-row">
          <label className="v-field-label" htmlFor="prism-e2b-key">E2B 沙箱 API Key</label>
          <span className="v-field-badge">云端沙箱</span>
        </div>
        <div className="v-input-wrap">
          <span className="v-input-lead" aria-hidden="true"><Box size={14} /></span>
          <input
            id="prism-e2b-key"
            type={show ? 'text' : 'password'}
            autoComplete="off"
            className="v-input v-input-password"
            maxLength={512}
            placeholder="e2b_..."
            value={inputE2b}
            onChange={(e) => setInputE2b(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSave();
            }}
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="v-input-toggle"
            title={show ? '隐藏密钥' : '显示密钥'}
            aria-label={show ? '隐藏密钥' : '显示密钥'}
          >
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <p className="v-field-hint">
          用于创建隔离的运行环境。环境变量：<code>E2B_API_KEY</code>。
        </p>
      </div>

      <div className="v-form-divider" />
      <div className="v-form-section-label">QQ BOT · 通知通道</div>
      <div className="v-qq-title">
        <MessageCircle size={14} aria-hidden="true" />
        <span>QQ 机器人通知</span>
        <small>任务完成后推送</small>
      </div>

      <div className="v-field-group v-key-section">
        <label className="v-field-label" htmlFor="prism-qq-appid">QQ Bot AppID</label>
        <div className="v-input-wrap">
          <span className="v-input-lead" aria-hidden="true"><KeyRound size={14} /></span>
          <input
            id="prism-qq-appid"
            className="v-input"
            maxLength={128}
            placeholder="1905478960"
            value={inputQQAppId}
            onChange={(e) => setInputQQAppId(e.target.value)}
          />
        </div>
      </div>

      <div className="v-field-group v-key-section">
        <label className="v-field-label" htmlFor="prism-qq-secret">QQ Bot AppSecret</label>
        <div className="v-input-wrap">
          <span className="v-input-lead" aria-hidden="true"><KeyRound size={14} /></span>
          <input
            id="prism-qq-secret"
            type={show ? 'text' : 'password'}
            autoComplete="off"
            className="v-input v-input-password"
            maxLength={512}
            placeholder="留空则用环境变量 QQ_BOT_APP_SECRET"
            value={inputQQSecret}
            onChange={(e) => setInputQQSecret(e.target.value)}
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="v-input-toggle"
            title={show ? '隐藏密钥' : '显示密钥'}
            aria-label={show ? '隐藏密钥' : '显示密钥'}
          >
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      </div>

      <div className="v-field-group v-key-section">
        <label className="v-field-label" htmlFor="prism-qq-openid">接收者（user_openid）</label>
        <div className="v-input-wrap">
          <span className="v-input-lead" aria-hidden="true"><MessageCircle size={14} /></span>
          <input
            id="prism-qq-openid"
            className="v-input"
            maxLength={512}
            placeholder="绑定后自动填入（或留空用环境变量）"
            value={inputQQOpenid}
            onChange={(e) => setInputQQOpenid(e.target.value)}
          />
        </div>
      </div>

      <button
        type="button"
        onClick={handleBind}
        disabled={binding}
        className="v-btn v-btn-outline v-bind-btn"
      >
        {binding ? (
          <>
            <Loader2 size={13} className="animate-spin" />
            绑定中…
          </>
        ) : (
          '绑定机器人（自动获取 openid）'
        )}
      </button>
      {bindStatus && <p className="v-field-hint" style={{ marginTop: 7, color: 'var(--v-cyan-deep)' }}>{bindStatus}</p>}
      {bindError && <p className="v-error-text" style={{ marginTop: 7 }}>{bindError}</p>}
      <p className="v-field-hint" style={{ marginTop: 7 }}>
        点「绑定」后会自动连接 QQ 网关，然后用 QQ 私聊机器人发一条消息，即可自动回填 openid。
      </p>

      <div className="v-form-actions">
        <button
          type="button"
          onClick={handleSave}
          className="v-btn v-btn-primary"
          disabled={saved}
        >
          {saved ? (
            <>
              <Check size={14} /> 已保存
            </>
          ) : (
            '保存'
          )}
        </button>
        {hasAnyKey && (
          <button
            type="button"
            onClick={handleClear}
            className="v-btn v-btn-danger"
            title="清除当前浏览器中的本地密钥"
          >
            <Trash2 size={14} />
            清除
          </button>
        )}
      </div>
      <p className="v-secure-note">
        <Lock size={12} aria-hidden="true" />
        <span>密钥只保存在当前浏览器；服务端不会持久化这些字段，请不要把真实密钥粘贴到公开会话中。</span>
      </p>
    </div>
  );
}
