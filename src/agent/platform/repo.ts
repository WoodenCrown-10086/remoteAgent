import { desc, eq } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import { getDb } from '@/db/db';
import * as schema from '@/db/schema';
import type { AgentDefRow, MethodologyDefRow, SkillDefRow, ToolDefRow } from '@/db/schema';
import type { AgentConfig, AgentDef, BuiltinToolDef } from './types';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

// ── Agents ──

export function rowToAgentDef(row: AgentDefRow): AgentDef {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    status: row.status,
    version: row.version,
    config: parseJson<AgentConfig>(row.config, {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listAgentDefs(): Promise<AgentDef[]> {
  const db = getDb();
  const rows = await db.select().from(schema.agentDefs);
  return rows.map(rowToAgentDef);
}

export async function getAgentDef(id: string): Promise<AgentDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.agentDefs).where(eq(schema.agentDefs.id, id)).limit(1);
  return rows[0] ? rowToAgentDef(rows[0]) : null;
}

export async function getAgentDefBySlug(slug: string): Promise<AgentDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.agentDefs).where(eq(schema.agentDefs.slug, slug)).limit(1);
  return rows[0] ? rowToAgentDef(rows[0]) : null;
}

export async function createAgentDef(input: {
  slug: string;
  name: string;
  description?: string;
  status?: string;
  config: AgentConfig;
}): Promise<AgentDef> {
  const db = getDb();
  const now = new Date().toISOString();
  const row: AgentDefRow = {
    id: uuid(),
    slug: input.slug,
    name: input.name,
    description: input.description ?? '',
    status: input.status ?? 'active',
    version: 1,
    config: JSON.stringify(input.config ?? {}),
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(schema.agentDefs).values(row);
  return rowToAgentDef(row);
}

export async function updateAgentDef(
  id: string,
  patch: Partial<{
    slug: string;
    name: string;
    description: string;
    status: string;
    config: AgentConfig;
  }>,
): Promise<AgentDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.agentDefs).where(eq(schema.agentDefs.id, id)).limit(1);
  if (!rows[0]) return null;
  const cur = rows[0];
  const data: Partial<AgentDefRow> = { updatedAt: new Date().toISOString(), version: cur.version + 1 };
  if (patch.slug !== undefined) data.slug = patch.slug;
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.description !== undefined) data.description = patch.description;
  if (patch.status !== undefined) data.status = patch.status;
  if (patch.config !== undefined) data.config = JSON.stringify(patch.config);
  await db.update(schema.agentDefs).set(data).where(eq(schema.agentDefs.id, id));
  return rowToAgentDef({ ...cur, ...data } as AgentDefRow);
}

export async function deleteAgentDef(id: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db.delete(schema.agentDefs).where(eq(schema.agentDefs.id, id)).returning({ id: schema.agentDefs.id });
  return deleted.length > 0;
}

// ── Tools ──

export interface ToolDef {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  requires: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export function rowToToolDef(row: ToolDefRow): ToolDef {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    capabilities: parseJson<string[]>(row.capabilities, []),
    requires: parseJson<string[]>(row.requires, []),
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listToolDefs(): Promise<ToolDef[]> {
  const db = getDb();
  const rows = await db.select().from(schema.toolDefs);
  return rows.map(rowToToolDef).sort((a, b) => a.id.localeCompare(b.id));
}

export async function insertToolDefIfMissing(def: BuiltinToolDef): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  const exists = await db.select().from(schema.toolDefs).where(eq(schema.toolDefs.id, def.id)).limit(1);
  if (exists[0]) return;
  await db.insert(schema.toolDefs).values({
    id: def.id,
    name: def.name,
    description: def.description,
    capabilities: JSON.stringify(def.capabilities || []),
    requires: JSON.stringify(def.requires || []),
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });
}

// ── Skills ──

export interface SkillDef {
  id: string;
  name: string;
  description: string;
  body: string;
  triggers: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

function rowToSkillDef(row: SkillDefRow): SkillDef {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    body: row.body,
    triggers: row.triggers,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listSkillDefs(): Promise<SkillDef[]> {
  const db = getDb();
  const rows = await db.select().from(schema.skillDefs);
  return rows.map(rowToSkillDef).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getSkillDef(id: string): Promise<SkillDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.skillDefs).where(eq(schema.skillDefs.id, id)).limit(1);
  return rows[0] ? rowToSkillDef(rows[0]) : null;
}

export async function createSkillDef(input: {
  name: string;
  description?: string;
  body: string;
  triggers?: string;
}): Promise<SkillDef> {
  const db = getDb();
  const now = new Date().toISOString();
  const row: SkillDefRow = {
    id: uuid(),
    name: input.name,
    description: input.description ?? '',
    body: input.body,
    triggers: input.triggers ?? '',
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(schema.skillDefs).values(row);
  return rowToSkillDef(row);
}

export async function updateSkillDef(
  id: string,
  patch: Partial<{ name: string; description: string; body: string; triggers: string }>,
): Promise<SkillDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.skillDefs).where(eq(schema.skillDefs.id, id)).limit(1);
  if (!rows[0]) return null;
  const cur = rows[0];
  const data: Partial<SkillDefRow> = { updatedAt: new Date().toISOString(), version: cur.version + 1 };
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.description !== undefined) data.description = patch.description;
  if (patch.body !== undefined) data.body = patch.body;
  if (patch.triggers !== undefined) data.triggers = patch.triggers;
  await db.update(schema.skillDefs).set(data).where(eq(schema.skillDefs.id, id));
  return rowToSkillDef({ ...cur, ...data } as SkillDefRow);
}

export async function deleteSkillDef(id: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db.delete(schema.skillDefs).where(eq(schema.skillDefs.id, id)).returning({ id: schema.skillDefs.id });
  return deleted.length > 0;
}

// ── Methodologies ──

export interface MethodologyDef {
  id: string;
  name: string;
  description: string;
  content: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

function rowToMethodology(row: MethodologyDefRow): MethodologyDef {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    content: row.content,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listMethodologyDefs(): Promise<MethodologyDef[]> {
  const db = getDb();
  const rows = await db.select().from(schema.methodologyDefs);
  return rows.map(rowToMethodology).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getMethodologyDef(id: string): Promise<MethodologyDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.methodologyDefs).where(eq(schema.methodologyDefs.id, id)).limit(1);
  return rows[0] ? rowToMethodology(rows[0]) : null;
}

export async function createMethodologyDef(input: {
  name: string;
  description?: string;
  content: string;
}): Promise<MethodologyDef> {
  const db = getDb();
  const now = new Date().toISOString();
  const row: MethodologyDefRow = {
    id: uuid(),
    name: input.name,
    description: input.description ?? '',
    content: input.content,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(schema.methodologyDefs).values(row);
  return rowToMethodology(row);
}

export async function updateMethodologyDef(
  id: string,
  patch: Partial<{ name: string; description: string; content: string }>,
): Promise<MethodologyDef | null> {
  const db = getDb();
  const rows = await db.select().from(schema.methodologyDefs).where(eq(schema.methodologyDefs.id, id)).limit(1);
  if (!rows[0]) return null;
  const cur = rows[0];
  const data: Partial<MethodologyDefRow> = { updatedAt: new Date().toISOString(), version: cur.version + 1 };
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.description !== undefined) data.description = patch.description;
  if (patch.content !== undefined) data.content = patch.content;
  await db.update(schema.methodologyDefs).set(data).where(eq(schema.methodologyDefs.id, id));
  return rowToMethodology({ ...cur, ...data } as MethodologyDefRow);
}

export async function deleteMethodologyDef(id: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(schema.methodologyDefs)
    .where(eq(schema.methodologyDefs.id, id))
    .returning({ id: schema.methodologyDefs.id });
  return deleted.length > 0;
}

// ── Routing decisions ──

export async function insertRoutingDecision(input: {
  sessionId?: string | null;
  prompt: string;
  agentSlug: string;
  method: string;
  confidence?: number;
  reason?: string;
  candidates?: unknown;
}): Promise<void> {
  const db = getDb();
  await db.insert(schema.routingDecisions).values({
    id: uuid(),
    sessionId: input.sessionId ?? null,
    prompt: (input.prompt || '').slice(0, 500),
    agentSlug: input.agentSlug,
    method: input.method,
    confidence: input.confidence !== undefined ? String(input.confidence) : null,
    reason: input.reason ?? null,
    candidates: JSON.stringify(input.candidates ?? []),
    createdAt: new Date().toISOString(),
  });
}

export async function listRoutingDecisions(limit = 30): Promise<schema.RoutingDecisionRow[]> {
  const db = getDb();
  return db.select().from(schema.routingDecisions).orderBy(desc(schema.routingDecisions.createdAt)).limit(limit);
}
