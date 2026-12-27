'use client';

import { useEffect, useState, useCallback } from 'react';
import { Plus, Trash2, Loader2, BookOpen, User, RefreshCw } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface SkillItem {
  name: string;
  description: string;
  source?: 'system' | 'user';
}

/**
 * Skills 技能书架 · PRISM VEIL
 * 数据加载、添加、删除、Tab 状态沿用原有逻辑；只替换呈现与整理布局。
 */
export default function SkillsPanel() {
  const [user, setUser] = useState<SkillItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // 添加表单
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/skills');
      if (!res.ok) throw new Error('加载失败');
      const data = await res.json();
      setUser(data.user || []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(), 0); // 延迟到下一帧，避免 effect 内同步 setState
    return () => clearTimeout(t);
  }, [load]);

  const handleAdd = async () => {
    if (!name.trim() || !content.trim()) {
      setError('名称和内容不能为空');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description, content }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || '创建失败');
      }
      setName('');
      setDescription('');
      setContent('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (skillName: string) => {
    if (!confirm(`删除用户 skill "${skillName}"？`)) return;
    try {
      const res = await fetch(`/api/skills?name=${encodeURIComponent(skillName)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || '删除失败');
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
  };

  const SkillRow = ({ item }: { item: SkillItem }) => {
    const isUser = item.source === 'user';
    const deletable = item.source !== 'system'; // 系统来源不可删
    return (
      <div className="v-skill-row">
        <span className={`v-skill-glyph${isUser ? ' is-user' : ''}`} aria-hidden="true">
          {isUser ? <User size={13} /> : <BookOpen size={13} />}
        </span>
        <div className="v-skill-copy">
          <div className="v-skill-title-line">
            <span className="v-skill-name" title={item.name}>{item.name}</span>
            <span className={`v-skill-source${isUser ? ' is-user' : ''}`}>
              {item.source === 'system' ? '系统' : '用户'}
            </span>
          </div>
          {item.description && (
            <p className="v-skill-desc is-clamped" title={item.description}>{item.description}</p>
          )}
        </div>
        {deletable && (
          <button
            type="button"
            className="v-icon-btn v-icon-btn-sm v-skill-del"
            onClick={() => handleDelete(item.name)}
            title={`删除 ${item.name}`}
            aria-label={`删除 ${item.name}`}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
    );
  };

  const systemSkills = user.filter((s) => s.source === 'system');
  const userSkills = user.filter((s) => s.source === 'user');

  return (
    <div className="v-skills">
      <Tabs defaultValue="user" className="v-skills-tabs flex h-full flex-col gap-0">
        <div className="v-skills-toolbar">
          <span className="v-skills-counts">
            系统 <b>{systemSkills.length}</b> · 用户 <b>{userSkills.length}</b>
          </span>
          <button
            type="button"
            className="v-icon-btn v-icon-btn-sm"
            onClick={load}
            title="刷新 Skills"
            aria-label="刷新 Skills"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        <TabsList variant="line" className="v-ins-tabs">
          <TabsTrigger value="system">
            <BookOpen size={13} /> 系统 Skill
          </TabsTrigger>
          <TabsTrigger value="user">
            <User size={13} /> 用户 Skill
          </TabsTrigger>
        </TabsList>

        {/* 系统 Skill（Agent 内置，只读） */}
        <TabsContent value="system" className="min-h-0 flex-1">
          <ScrollArea className="h-full">
            <div className="v-skills-tabinner">
              <p className="v-note">
                Agent 内置开发规范（<code>src/agent/system-skills/</code>），只读。任务匹配适用场景时
                Agent 会自动 <code>read_skill</code> 加载，也可用 <code>@skill-name</code> 强制指定。
              </p>
              {systemSkills.length === 0 && !loading ? (
                <p className="v-skill-empty">暂无系统 skill</p>
              ) : (
                <div className="v-skill-list">
                  {systemSkills.map((s, i) => <SkillRow key={`${s.name}-${i}`} item={s} />)}
                </div>
              )}
            </div>
          </ScrollArea>
        </TabsContent>

        {/* 用户 Skill（可增删） */}
        <TabsContent value="user" className="min-h-0 flex-1">
          <ScrollArea className="h-full">
            <div className="v-skills-tabinner">
              <p className="v-note">
                你自己的 skill，存放在 <code>.agent/skills/</code>。Agent 可通过 <code>read_skill</code> 按需加载。
              </p>
              {userSkills.length === 0 && !loading ? (
                <p className="v-skill-empty">暂无用户 skill，在下方添加一个。</p>
              ) : (
                <div className="v-skill-list">
                  {userSkills.map((s, i) => <SkillRow key={`${s.name}-${i}`} item={s} />)}
                </div>
              )}

              <div className="v-skill-add">
                <b>添加新 Skill</b>
                <div className="v-field-group">
                  <label className="v-field-label" htmlFor="prism-skill-name">名称</label>
                  <div className="v-input-wrap">
                    <input
                      id="prism-skill-name"
                      className="v-input v-input-ui"
                      maxLength={49}
                      placeholder="名称（如 my-workflow）"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                </div>
                <div className="v-field-group">
                  <label className="v-field-label" htmlFor="prism-skill-desc">一句话描述</label>
                  <div className="v-input-wrap">
                    <input
                      id="prism-skill-desc"
                      className="v-input v-input-ui"
                      maxLength={200}
                      placeholder="一句话描述（可选）"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>
                </div>
                <div className="v-field-group">
                  <label className="v-field-label" htmlFor="prism-skill-content">Skill 内容</label>
                  <textarea
                    id="prism-skill-content"
                    maxLength={30000}
                    placeholder="Skill 内容（markdown，含使用说明）"
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    className="v-textarea is-mono"
                    style={{ minHeight: 96 }}
                  />
                </div>
                {error && <p className="v-error-text" style={{ marginTop: 9 }} role="alert">{error}</p>}
                <button
                  type="button"
                  className="v-btn v-btn-primary v-btn-block"
                  onClick={handleAdd}
                  disabled={submitting}
                >
                  {submitting ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Plus size={13} />
                  )}
                  保存到 .agent/skills/
                </button>
              </div>
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>
    </div>
  );
}
