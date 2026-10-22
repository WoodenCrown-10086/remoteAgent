'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, Eye, EyeOff, Check, Loader2, KeyRound, Send } from 'lucide-react';

/**
 * 面试提醒配置面板
 * - 填面试看板账号/密码（密码只用于换 API Key，服务端不存密码，只存 Key）
 * - 提醒时间（精确到小时，默认 9 点）
 * - 提前1天提醒 / 当天提醒（可分别开关）
 * - 总开关
 * 配置存服务端 SQLite，定时任务（scripts/interview-reminder.mjs）读取。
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
    <div className="p-4">
      <p className="text-xs leading-relaxed text-gray-500">
        对接「面试进度看板」，每天早上到点提醒当天/明天的已预约面试，并附带 AI 复习建议。
        账号密码仅用于换取看板 API Key，<b>密码不会保存到服务器</b>。
      </p>

      {/* 账号 */}
      <label className="mt-4 block text-xs font-medium text-gray-600">
        面试看板账号
      </label>
      <div className="mt-1 flex items-center gap-2 rounded-lg border px-3 py-2 focus-within:border-blue-400 focus-within:ring-1 focus-within:ring-blue-400">
        <KeyRound size={14} className="shrink-0 text-gray-400" />
        <input
          className="flex-1 bg-transparent text-sm outline-none"
          placeholder="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </div>

      {/* 密码 */}
      <label className="mt-3 block text-xs font-medium text-gray-600">
        面试看板密码
        <span className="ml-1 font-normal text-gray-400">
          {configured ? '（已配置，留空则不修改）' : '（首次需填写）'}
        </span>
      </label>
      <div className="mt-1 flex items-center gap-2 rounded-lg border px-3 py-2 focus-within:border-blue-400 focus-within:ring-1 focus-within:ring-blue-400">
        <input
          type={showPwd ? 'text' : 'password'}
          className="flex-1 bg-transparent text-sm outline-none"
          placeholder="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="button"
          onClick={() => setShowPwd((v) => !v)}
          className="shrink-0 text-gray-400 hover:text-gray-600"
          title={showPwd ? '隐藏' : '显示'}
        >
          {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>

      {/* 提醒时间 */}
      <label className="mt-3 block text-xs font-medium text-gray-600">
        提醒时间（精确到小时）
      </label>
      <div className="mt-1 flex items-center gap-2 rounded-lg border px-3 py-2">
        <CalendarClock size={14} className="shrink-0 text-gray-400" />
        <select
          className="flex-1 bg-transparent text-sm outline-none"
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

      {/* 提醒类型开关 */}
      <div className="mt-4 space-y-2">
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

      {error && <p className="mt-3 text-xs text-red-500">{error}</p>}
      {status && <p className="mt-3 text-xs text-green-600">{status}</p>}

      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-500 px-4 py-2 text-sm text-white hover:bg-blue-600 disabled:opacity-50"
      >
        {saving ? (
          <Loader2 size={14} className="animate-spin" />
        ) : status ? (
          <Check size={14} />
        ) : (
          <Check size={14} />
        )}
        保存
      </button>

      {/* 测试连通性：认证成功后可用 */}
      <button
        type="button"
        onClick={test}
        disabled={!configured || testing}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-blue-200 px-4 py-2 text-sm text-blue-600 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
        title={configured ? '发送一条测试消息到 QQ，验证整条链路' : '请先保存账号密码完成认证'}
      >
        {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
        {configured ? '测试连通性' : '认证后可用'}
      </button>
      {testResult && (
        <p
          className={`mt-2 whitespace-pre-line text-xs ${testResult.ok ? 'text-green-600' : 'text-red-500'}`}
        >
          {testResult.text}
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
    <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-100 px-3 py-2 hover:bg-gray-50">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 shrink-0 accent-blue-600"
      />
      <span className="min-w-0">
        <span className="block text-xs font-medium text-foreground">{label}</span>
        {desc && <span className="block text-[11px] text-muted-foreground">{desc}</span>}
      </span>
    </label>
  );
}
