import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';

// ── sessions 会话表 ──

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull().default('未命名会话'),
    sandboxId: text('sandbox_id'),
    status: text('status').notNull().default('active'), // active | paused | killed
    taskStatus: text('task_status'), // running | completed | failed | aborted | null
    summary: text('summary'),                       // 滚动摘要
    summaryTokens: integer('summary_tokens'),       // 摘要 token 数
    summarySeq: integer('summary_seq'),             // 已并入摘要的最后一条消息 sequence
    phase: text('phase'),                           // 当前阶段：planning | coding | reviewing | evaluating | testing | done
    phaseStatus: text('phase_status'),              // 阶段状态：running | passed | failed
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_sessions_updated').on(t.updatedAt)],
);

// ── messages 消息表（细粒度事件存储）──

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // user | assistant | system
    type: text('type').notNull(),
    // user_message | text | tool_call | tool_result | tool_error
    // | step | step_finish | done | error

    content: text('content'),

    // JSON 扩展字段
    metadata: text('metadata'), // { toolName, toolArgs, toolResult, stepIndex, finishReason... }

    stepIndex: integer('step_index'),
    sequence: integer('sequence').notNull(), // 会话内全局排序
    sandboxId: text('sandbox_id'),

    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_messages_session').on(t.sessionId),
    index('idx_messages_sequence').on(t.sessionId, t.sequence),
  ],
);

// ── message_chunks 消息块表（RAG 向量检索）──

export const messageChunks = sqliteTable(
  'message_chunks',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    sourceMessageId: text('source_message_id'),
    content: text('content').notNull(),
    embedding: text('embedding').notNull(),  // JSON 数组字符串
    kind: text('kind').notNull(),            // user | assistant_text | tool_result | file
    seqFrom: integer('seq_from'),
    seqTo: integer('seq_to'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_chunks_session').on(t.sessionId)],
);

// ── 类型导出 ──

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;
export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
export type MessageChunk = typeof messageChunks.$inferSelect;
export type NewMessageChunk = typeof messageChunks.$inferInsert;

// ── agent_tasks 子 Agent 状态表（按 session 持久化，刷新后可查询恢复）──

export const agentTasks = sqliteTable(
  'agent_tasks',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    agentId: text('agent_id').notNull(),   // 节点 id（如 planner-1、coder-2）
    agentRole: text('agent_role').notNull(), // planner | coder | reviewer | evaluator
    status: text('status').notNull(),       // running | passed | failed
    task: text('task'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_agent_tasks_session').on(t.sessionId)],
);

export type AgentTask = typeof agentTasks.$inferSelect;
export type NewAgentTask = typeof agentTasks.$inferInsert;

// ── artifacts 结构化交付物表（table / form / markdown / links / kv …）──
// 由子 Agent 通过 publish_artifact 工具发布；前端按 kind 渲染（ArtifactView）。

export const artifacts = sqliteTable(
  'artifacts',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    payload: text('payload').notNull(), // JSON
    agentId: text('agent_id'),
    taskId: text('task_id'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_artifacts_session').on(t.sessionId)],
);

export type Artifact = typeof artifacts.$inferSelect;
export type NewArtifact = typeof artifacts.$inferInsert;

// ── Agent 平台（v2 MVP）：Agent Registry / Tool / Skill / Methodology / 路由决策 ──

export const agentDefs = sqliteTable(
  'agent_defs',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('active'), // active | disabled
    version: integer('version').notNull().default(1),
    config: text('config').notNull(), // JSON AgentConfig
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_agent_defs_slug').on(t.slug)],
);

export type AgentDefRow = typeof agentDefs.$inferSelect;

export const toolDefs = sqliteTable('tool_defs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  capabilities: text('capabilities').notNull().default('[]'),
  requires: text('requires').notNull().default('[]'),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export type ToolDefRow = typeof toolDefs.$inferSelect;

export const skillDefs = sqliteTable('skill_defs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  body: text('body').notNull().default(''),
  triggers: text('triggers').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export type SkillDefRow = typeof skillDefs.$inferSelect;

export const methodologyDefs = sqliteTable('methodology_defs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  content: text('content').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export type MethodologyDefRow = typeof methodologyDefs.$inferSelect;

export const routingDecisions = sqliteTable('routing_decisions', {
  id: text('id').primaryKey(),
  sessionId: text('session_id'),
  prompt: text('prompt').notNull().default(''),
  agentSlug: text('agent_slug'),
  method: text('method').notNull(), // explicit | rule | embedding | llm | fallback
  confidence: text('confidence'),
  reason: text('reason'),
  candidates: text('candidates'),
  createdAt: text('created_at').notNull(),
});

export type RoutingDecisionRow = typeof routingDecisions.$inferSelect;

// ── interview_settings 面试提醒配置表（单例，id 恒为 1）──

export const interviewSettings = sqliteTable('interview_settings', {
  id: integer('id').primaryKey().default(1),
  username: text('username').notNull().default(''),
  apiKey: text('api_key').notNull().default(''),
  reminderHour: integer('reminder_hour').notNull().default(9),
  remindDayBefore: integer('remind_day_before').notNull().default(1),
  remindSameDay: integer('remind_same_day').notNull().default(1),
  enabled: integer('enabled').notNull().default(0),
  lastRemindDate: text('last_remind_date'),
  updatedAt: text('updated_at').notNull(),
});

export type InterviewSettings = typeof interviewSettings.$inferSelect;
export type NewInterviewSettings = typeof interviewSettings.$inferInsert;
