'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, Eye, EyeOff, Check, Loader2, KeyRound, Send } from 'lucide-react';

/**
 * 面试提醒配置 · PRISM VEIL
 * 保留原有读取、保存、测试连通性的全部逻辑；只替换视觉与表单结构。
 * 账号 / 密码并排，其余长说明独占一行，避免在 446px 检查器内挤压。
 */
export default function InterviewSettings() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reminderHour, setReminderHour] = useState(9);
  const [remindDayBefore, setRemindDayBefore] = useState(true);
  const [remindSameDay, setRemindSameDay] = useState(true);
  const [enabled, setEnabled] = useState(false);

  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/interview-settings');
      if (res.ok) {
        const d = await res.json();
        setUsername(d.username || '');
        setReminderHour(d.reminderHour ?? 9);
        setRemindDayBefore(d.remindDayBefore ?? true);
        setRemindSameDay(d.remindSameDay ?? true);
        setEnabled(d.enabled ?? false);
        setConfigured(!!d.configured);
      }
    } catch {
      /* 忽略加载失败 */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => load(), 0);
    return () => clearTimeout(t);
  }, []);

  const save = async () => {
    setSaving(true);
    setError('');
    setStatus('');
    try {
      const res = await fetch('/api/interview-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          reminderHour,
          remindDayBefore,
          remindSameDay,
          enabled,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || '保存失败');
        return;
      }
      setPassword('');
      setStatus('已保存');
      setTimeout(() => setStatus(''), 1500);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/interview-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTestResult({ ok: false, text: d.error || '测试失败' });
        return;
      }
      const parts = [
        `${d.interview?.ok ? '✅' : '❌'} 面试看板：${d.interview?.message || '无返回'}`,
        `${d.qq?.ok ? '✅' : '❌'} QQ机器人：${d.qq?.message || '无返回'}`,
      ];
      setTestResult({ ok: !!(d.interview?.ok && d.qq?.ok), text: parts.join('\n') });
    } catch (e) {
      setTestResult({ ok: false, text: e instanceof Error ? e.message : '测试失败' });
    } finally {
      setTesting(false);
    }
  };

  const hourOptions = Array.from({ length: 24 }, (_, i) => i);

  return (
    <div className="v-form v-interview">
      <div className="v-connect-strip">
        <div className="v-connect-cell">
          <small>INTERVIEW BOARD</small>
          <b className={configured ? '' : 'is-warn'}>
            <i className="v-dot" aria-hidden="true" />
            {configured ? '看板配置已保存' : '看板待配置'}
          </b>
        </div>
        <div className="v-connect-cell">
          <small>REMINDER</small>
          <b className={enabled ? '' : 'is-warn'}>
            <i className="v-dot" aria-hidden="true" />
            {enabled ? '提醒已启用' : '提醒未启用'}
          </b>
        </div>
      </div>

      <p className="v-interview-intro">
        对接「面试进度看板」，每天到点提醒当天 / 明天的已预约面试，并附带 AI 复习建议。
        账号密码仅用于换取看板 API Key，<strong>密码不会保存到服务器</strong>。
      </p>

      <div className="v-field-grid">
        <div className="v-field-group">
          <label className="v-field-label" htmlFor="prism-board-account">面试看板账号</label>
          <div className="v-input-wrap">
            <span className="v-input-lead" aria-hidden="true"><KeyRound size={14} /></span>
            <input
              id="prism-board-account"
              className="v-input"
              autoComplete="username"
              maxLength={128}
              placeholder="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
        </div>
        <div className="v-field-group">
          <label className="v-field-label" htmlFor="prism-board-password">
            面试看板密码
            <span className="v-field-hint is-inline">
              {configured ? '（已配置，留空不修改）' : '（首次需填写）'}
            </span>
          </label>
          <div className="v-input-wrap">
            <input
              id="prism-board-password"
              type={showPwd ? 'text' : 'password'}
              className="v-input v-input-password"
              autoComplete="current-password"
              maxLength={512}
              placeholder="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              className="v-input-toggle"
              title={showPwd ? '隐藏密码' : '显示密码'}
              aria-label={showPwd ? '隐藏密码' : '显示密码'}
            >
              {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>
      </div>

      <div className="v-field-group v-time-field">
        <label className="v-field-label" htmlFor="prism-reminder-hour">提醒时间（精确到小时）</label>
        <div className="v-select-wrap">
          <span className="v-input-lead" aria-hidden="true"><CalendarClock size={14} /></span>
          <select
            id="prism-reminder-hour"
            className="v-select"
            value={reminderHour}
            onChange={(e) => setReminderHour(parseInt(e.target.value, 10))}
          >
            {hourOptions.map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="v-toggle-list">
        <Toggle
          checked={remindDayBefore}
          onChange={setRemindDayBefore}
          label="提前 1 天提醒"
          desc="面试前一天提醒"
        />
        <Toggle
          checked={remindSameDay}
          onChange={setRemindSameDay}
          label="当天提醒"
          desc="面试当天早上再提醒一次"
        />
        <Toggle
          checked={enabled}
          onChange={setEnabled}
          label="启用提醒"
          desc="总开关，关闭后不发送任何提醒"
        />
      </div>

      {error && <p className="v-error-text" style={{ marginTop: 11 }} role="alert">{error}</p>}
      {status && <p className="v-success-text" style={{ marginTop: 11 }}>{status}</p>}

      <div className="v-interview-actions">
        <button
          type="button"
          onClick={save}
          disabled={saving || loading}
          className="v-btn v-btn-primary"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
          保存
        </button>
        <button
          type="button"
          onClick={test}
          disabled={!configured || testing}
          className="v-btn v-btn-outline"
          title={configured ? '发送一条测试消息到 QQ，验证整条链路' : '请先保存账号密码完成认证'}
        >
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          {configured ? '测试连通性' : '认证后可用'}
        </button>
      </div>
      {testResult && (
        <p className={`v-interview-result ${testResult.ok ? 'is-ok' : 'is-bad'}`}>
          {testResult.text.replace(/[✅❌]/g, '').trim()}
        </p>
      )}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  desc,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  desc?: string;
}) {
  return (
    <label className="v-toggle-row">
      <span className="v-toggle-copy">
        <b>{label}</b>
        {desc && <small>{desc}</small>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="v-switch"
      />
    </label>
  );
}
