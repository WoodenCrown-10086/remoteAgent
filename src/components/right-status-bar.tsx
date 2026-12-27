'use client';

import {
  Box,
  ScrollText,
  Terminal,
  KeyRound,
  Trash2,
  Loader2,
  BookOpen,
  CalendarClock,
} from 'lucide-react';

export type PanelKey = 'sandbox' | 'logs' | 'terminal' | 'apikey' | 'skills' | 'interview';

interface Props {
  activePanel: PanelKey | null;
  onPanelChange: (key: PanelKey) => void;
  sandboxId: string | null;
  loading: boolean;
  logCount: number;
  terminalCount: number;
  onKillSandbox: () => void;
}

interface RailButtonProps {
  label: string;
  title: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  badge?: number;
  online?: boolean;
  danger?: boolean;
  disabled?: boolean;
}

function RailButton({
  label,
  title,
  icon,
  active,
  onClick,
  badge,
  online,
  danger,
  disabled,
}: RailButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? `${title}（当前不可用）` : title}
      aria-label={title}
      aria-pressed={active || undefined}
      className={`v-rail-btn ${active ? 'is-active' : ''} ${danger ? 'is-kill' : ''}`}
    >
      <span className="v-rail-ico">
        {icon}
        {online ? <i className="v-rail-online" aria-hidden="true" /> : null}
        {badge !== undefined && badge > 0 ? (
          <span className="v-rail-badge">{badge > 99 ? '99+' : badge}</span>
        ) : null}
      </span>
      <span>{label}</span>
    </button>
  );
}

/**
 * 悬浮工具轨 · PRISM VEIL 暮色折光
 * 六个面板入口 + 销毁沙箱的点击行为与原组件完全一致。
 */
export default function RightStatusBar({
  activePanel,
  onPanelChange,
  sandboxId,
  loading,
  logCount,
  terminalCount,
  onKillSandbox,
}: Props) {
  return (
    <nav className="v-rail" aria-label="运行工具">
      <RailButton
        label="沙箱"
        title="打开沙箱面板 · 文件 / 预览 / 环境"
        icon={<Box size={17} />}
        active={activePanel === 'sandbox'}
        online={!!sandboxId}
        onClick={() => onPanelChange('sandbox')}
      />
      <RailButton
        label="日志"
        title="打开运行日志"
        icon={<ScrollText size={17} />}
        active={activePanel === 'logs'}
        badge={logCount}
        onClick={() => onPanelChange('logs')}
      />
      <RailButton
        label="终端"
        title="打开终端输出"
        icon={<Terminal size={17} />}
        active={activePanel === 'terminal'}
        badge={terminalCount}
        onClick={() => onPanelChange('terminal')}
      />
      <RailButton
        label="API"
        title="打开 API 与 QQ 机器人设置"
        icon={<KeyRound size={17} />}
        active={activePanel === 'apikey'}
        onClick={() => onPanelChange('apikey')}
      />
      <RailButton
        label="Skills"
        title="打开 Skills 面板"
        icon={<BookOpen size={17} />}
        active={activePanel === 'skills'}
        onClick={() => onPanelChange('skills')}
      />
      <RailButton
        label="面试"
        title="打开面试提醒设置"
        icon={<CalendarClock size={17} />}
        active={activePanel === 'interview'}
        onClick={() => onPanelChange('interview')}
      />
      <span className="v-rail-divider" aria-hidden="true" />
      <RailButton
        label="销毁"
        title="销毁当前沙箱"
        icon={loading ? <Loader2 size={17} className="animate-spin" /> : <Trash2 size={17} />}
        active={false}
        danger
        disabled={!sandboxId || loading}
        onClick={onKillSandbox}
      />
    </nav>
  );
}
