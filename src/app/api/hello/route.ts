import { Sandbox } from '@e2b/code-interpreter';
import { Orchestrator } from '@/agent/orchestrator';
import { getCapability } from '@/agent/capabilities';
import type { CapabilityContext, ArtifactInput } from '@/agent/capabilities';
import { routeRequest } from '@/agent/platform/router';
import { buildPromptAgentRuntime, type PromptAgentRuntime } from '@/agent/platform/prompt-agent';
import { resolveModelId } from '@/agent/model-router';
import { runAgent, createPersistCallback } from '@/agent/runner';
import { taskManager } from '@/lib/task-manager';
import { ContextManager } from '@/agent/memory/context-manager';
import { createEmbeddingProvider } from '@/agent/memory/embedding';
import { createMemorySearchTool } from '@/agent/tools/memory-search';
import {
  initDb,
  createSession,
  getSession,
  updateSession,
  insertMessage,
  getNextSequence,
  upsertAgentTask,
  clearAgentTasks,
  insertArtifact,
} from '@/db/db';
import { createReadSkillTool } from '@/agent/tools';
import { createDispatchTool } from '@/agent/tools/dispatch';
import { createPlanTool } from '@/agent/tools/plan';
import { sendC2CMessage } from '@/lib/qq-bot';
import { buildQqTaskMessage } from '@/lib/qq-notify';
import { insertQqOutboundMessage } from '@/lib/qq-inbound-db';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json();
  const { prompt, sandboxId, skills: requestedSkills, sessionId } = body;
  const shouldKill: boolean = body.action === 'kill';
  // 快速模式：跳过 3-planner 共识 / reviewer / evaluator，只走 coder（+ 自动验证）→ 总结
  const agentMode: 'fast' | 'full' =
    body.mode === 'fast' || process.env.AGENT_MODE === 'fast' ? 'fast' : 'full';

  // ── 从请求头读取 API key（前端设置优先，回退环境变量）──
  const apiKey = req.headers.get('x-api-key') || undefined;
  const e2bApiKey = req.headers.get('x-e2b-api-key') || undefined;
  // QQ 机器人配置（前端设置优先，回退环境变量）
  const qqBotAppId = req.headers.get('x-qq-bot-app-id') || undefined;
  const qqBotAppSecret = req.headers.get('x-qq-bot-app-secret') || undefined;
  const qqBotOpenid = req.headers.get('x-qq-bot-openid') || undefined;
  // QQ 入站消息触发的任务：带 msg_id/msg_seq 就做「被动回复」（60 分钟内最多 4 次）
  const qqMsgId = req.headers.get('x-qq-msg-id') || undefined;
  const qqMsgSeqRaw = req.headers.get('x-qq-msg-seq');
  const qqMsgSeq = qqMsgSeqRaw && Number.isFinite(Number(qqMsgSeqRaw)) ? Number(qqMsgSeqRaw) : undefined;

  // ── 接口生命周期日志（供系统日志面板调试）──
  console.log(`[api] POST /api/hello 调用`, {
    sessionId: sessionId?.slice(0, 8),
    action: body.action || 'pause',
    promptLen: prompt?.length,
    hasApiKey: !!apiKey,
    hasE2bKey: !!e2bApiKey,
  });

  // ── 0. 数据库 ──
  await initDb();

  // ── 1. 会话 ──
  // 原则：一个会话绑定一个独立沙箱（sessions.sandbox_id 为权威）
  // 前端传入的 sandboxId 只在会话未绑定时作为兜底，绝不覆盖已绑定值
  let currentSessionId: string;
  let boundSandboxId: string | undefined = sandboxId || undefined;
  if (sessionId) {
    currentSessionId = sessionId;
    const existing = await getSession(sessionId);
    if (existing?.sandboxId) {
      // 会话已绑定沙箱 → 优先使用绑定值，忽略前端传入
      boundSandboxId = existing.sandboxId;
    }
    await updateSession(sessionId, {
      status: 'active',
      phase: null,
      phaseStatus: null,
    });
  } else {
    // 新建会话：以首条消息作为标题，绑定前端传入的沙箱（若有）
    const session = await createSession({
      title: prompt.slice(0, 100),
      sandboxId: sandboxId || undefined,
    });
    currentSessionId = session.id;
    boundSandboxId = sandboxId || undefined;
  }

  // ── 1.2 Session 互斥（同步原子占位）──
  // 同一 session 不允许并发跑两个任务：否则两边各自 buildContext 读同一份历史、交错写 messages → 上下文串。
  // taskManager.tryClaim 是同步 check-and-set；QQ 入站另有 busy 预检，这里兜底它的竞态。
  if (!taskManager.tryClaim(currentSessionId)) {
    console.warn(`[api] 会话 ${currentSessionId.slice(0, 8)} 已有任务在运行，拒绝并发请求 (409)`);
    return Response.json(
      { error: '该会话有任务正在运行，请稍候再试', code: 'SESSION_BUSY' },
      { status: 409 },
    );
  }
  let sessionClaimed = true;

  try {
  // ── 1.5 Agent 路由（内核服务）：显式 → 规则 → embedding → LLM 分类 → fallback ──
  // 选的是「入口 Agent」（agent_defs 表里的一条注册记录），不是旧的角色池。
  const routeDecision = await routeRequest({
    prompt,
    explicitAgent: typeof body.agent === 'string' ? body.agent : undefined,
    apiKey,
    sessionId: currentSessionId,
  });
  const routedAgent = routeDecision.agent;
  const capability = routedAgent.config.engine
    ? getCapability(routedAgent.config.engine)
    : undefined;
  console.log(
    `[agent] ${routedAgent.slug} v${routedAgent.version} via ${routeDecision.method}` +
      (capability ? ` (engine=${capability.id})` : ' (prompt-agent)'),
  );

  // ── 2. System Prompt ──
  //   - engine Agent（coding / data-report）：用原 capability.buildPrompt（快/全模式）
  //   - Prompt Agent（管理员新建）：稍后用 buildPromptAgentRuntime（persona + 方法论 + skills + tools）
  let systemPrompt = capability
    ? await capability.buildPrompt({ prompt, requestedSkills, mode: agentMode })
    : '';

  // ── 2.5 构建上下文（加载历史 + 必要时压缩）──
  // ── 2.6 记忆管理器（增量摘要 + 向量检索）──
  // 嵌入用 API（默认 http=硅基流动）：EMBEDDING_PROVIDER=gemini|openai|http|none
  const embeddingProviderName =
    (process.env.EMBEDDING_PROVIDER as 'gemini' | 'openai' | 'http' | 'none') || 'http';
  const embeddingKey = process.env.EMBEDDING_API_KEY || apiKey;
  const embeddingProvider = createEmbeddingProvider(embeddingProviderName, embeddingKey);
  const contextManager = new ContextManager({
    sessionId: currentSessionId,
    embeddingProvider,
    apiKey,
    enableVector: embeddingProviderName !== 'none',
  });
  const ctx = await contextManager.buildContext(prompt);
  // 将压缩摘要注入 system prompt
  if (ctx.summary) {
    systemPrompt += `\n\n## 历史上下文摘要\n${ctx.summary}`;
  }

  console.log(
    `[context] session=${currentSessionId.slice(0, 8)} messages=${ctx.messages.length} tokens=${ctx.totalTokens} compressed=${ctx.compressed}`,
  );

  // ── 2.8 写入用户消息（提前到沙箱创建前） ──
  // 沙箱创建（e2b API）可能耗时数秒；若用户在此期间刷新页面，需保证用户消息已落库，
  // 否则刷新后「本轮输入」会丢失，直到后台任务产出新消息才被补全。
  // 用户消息不依赖沙箱，sandboxId 先用绑定值（未绑定时为 null）。
  const sequence = await getNextSequence(currentSessionId);
  await insertMessage({
    sessionId: currentSessionId,
    role: 'user',
    type: 'user',
    content: prompt,
    sequence,
    sandboxId: boundSandboxId,
  });

  // ── 3. 沙箱（用会话绑定值，前端传入仅兜底） ──
  let sandbox: Sandbox | null = null;
  let sandboxCreated = false;
  // 沙箱超时（e2b 绝对 TTL，从创建起倒计时，普通 API 调用不续期）：
  // 到点默认 kill（文件销毁）→ 配置 onTimeout:'pause' 改为自动快照保留（文件不丢）。
  // 如需超长任务，可加大此值或工具活动时调用 sandbox.setTimeout() 续期。
  const SANDBOX_TIMEOUT_MS = 3_600_000;
  const SANDBOX_LIFECYCLE = { onTimeout: 'pause' as const };
  // 测试增强模板（见 e2b-template/）：预装 vitest / jest / playwright / pytest 等。
  // 不设 E2B_SANDBOX_TEMPLATE 时用 E2B 默认模板。
  const SANDBOX_TEMPLATE = (process.env.E2B_SANDBOX_TEMPLATE || '').trim();
  const createSandbox = async (): Promise<Sandbox> => {
    const opts = {
      timeoutMs: SANDBOX_TIMEOUT_MS,
      apiKey: e2bApiKey,
      lifecycle: SANDBOX_LIFECYCLE,
    };
    if (SANDBOX_TEMPLATE) {
      return (await Sandbox.create(SANDBOX_TEMPLATE, opts)) as Sandbox;
    }
    return (await Sandbox.create(opts)) as Sandbox;
  };
  if (boundSandboxId) {
    try {
      sandbox = (await Sandbox.connect(boundSandboxId, {
        timeoutMs: SANDBOX_TIMEOUT_MS,
        apiKey: e2bApiKey,
      })) as Sandbox;
    } catch {
      sandbox = await createSandbox();
      sandboxCreated = true;
    }
  } else {
    sandbox = await createSandbox();
    sandboxCreated = true;
  }

  // ── 3.5 沙箱就绪后立即绑定到会话 ──
  // 不依赖 onFinish 时序（onFinish 在 SSE 流结束后才执行，且其闭包
  // 引用的 sandbox 变量可能在流处理过程中失去 sandboxId）
  if (!shouldKill && sandbox?.sandboxId) {
    await updateSession(currentSessionId, {
      sandboxId: sandbox.sandboxId,
    }).catch((e) => console.error('[db sandbox bind]', e.message));
    console.log(`[route] 沙箱已绑定到会话: ${currentSessionId.slice(0, 8)} → ${sandbox.sandboxId.slice(0, 12)}`);
  }

  // ── 4. 工具 ──
  // 主 Agent 是纯编排者：不注入任何沙箱工具（write_file / execute_command / read_file 等），
  // 只保留 dispatch + read_skill（读取 skill 正文用于分发决策），从能力层面杜绝「自己完成任务」。
  const tools: Record<string, unknown> = {
    read_skill: createReadSkillTool(),
  };

  // ── 4.1 多 Agent 调度器（主 Agent 通过 dispatch 派发子任务） ──
  // 子 Agent 事件通过 onLiveEmit 拿到的 pushSubEvent 实时推入 SSE 流（不再积压等待主 Agent 事件）
  let pushSubEvent: ((ev: Record<string, unknown>) => void) | undefined;
  // 主 Agent 最终总结（任务完成后用于 QQ 机器人通知）
  let finalSummary = '';

  // ── 4.0 能力上下文：结构化交付物发布（artifacts 表 + SSE `artifact` 事件）──
  // 所有 orchestrator / 能力事件共用的出口：落库需要的状态 + 推 SSE
  const publishedThisRun: ArtifactInput[] = [];
  const onOrchestratorEvent = (data: Record<string, unknown>) => {
    // 子 Agent 状态落库（刷新后可按 session 查询恢复）
    const d = data as {
      type?: string;
      agentId?: string;
      agentRole?: string;
      task?: string;
      status?: string;
    };
    // 阶段落库（sessions.phase / phase_status）→ 刷新页面/轮询后仍能恢复「当前阶段」
    if (d.type === 'phase') {
      const pd = data as { phase?: string; status?: string };
      updateSession(currentSessionId, {
        phase: pd.phase ?? null,
        phaseStatus: pd.status ?? null,
      }).catch((e) => console.error('[db phase] 更新失败:', e?.message || e));
    }
    if (d.type === 'agent_start' && d.agentId && d.agentRole) {
      upsertAgentTask({
        sessionId: currentSessionId,
        agentId: d.agentId,
        agentRole: d.agentRole,
        status: 'running',
        task: d.task,
      }).catch((e) => console.error('[db agent] upsert 失败:', e.message));
    } else if (d.type === 'agent_finish' && d.agentId && d.agentRole) {
      upsertAgentTask({
        sessionId: currentSessionId,
        agentId: d.agentId,
        agentRole: d.agentRole,
        status: d.status === 'failed' ? 'failed' : 'passed',
      }).catch((e) => console.error('[db agent] upsert 失败:', e.message));
    }
    pushSubEvent?.(data);
  };

  /** publish_artifact 的落地：写 artifacts 表 → SSE 广播 → 记录本次任务已发布 */
  const publishArtifact = async (input: ArtifactInput) => {
    const rec = await insertArtifact({
      sessionId: currentSessionId,
      kind: input.kind,
      title: input.title,
      description: input.description,
      payload: input.payload,
    });
    publishedThisRun.push(input);
    onOrchestratorEvent({
      type: 'artifact',
      artifact: {
        id: rec.id,
        kind: rec.kind,
        title: rec.title,
        description: rec.description,
        payload: input.payload,
        createdAt: rec.createdAt,
      },
    });
    console.log(`[artifact] 发布 ${rec.kind}「${rec.title}」 → session ${currentSessionId.slice(0, 8)}`);
    return { id: rec.id, kind: rec.kind, title: rec.title };
  };

  const capabilityContext: CapabilityContext = {
    sandbox,
    sessionId: currentSessionId,
    prompt,
    mode: agentMode,
    apiKey,
    emit: onOrchestratorEvent,
    publishArtifact,
    publishedThisRun,
  };

  // ── 4.2 运行时分派：engine Agent 走原 Orchestrator 团队；Prompt Agent 走 registry 配置 ──
  let orchestrator: Orchestrator | null = null;
  let promptAgentRuntime: PromptAgentRuntime | null = null;

  if (capability) {
    orchestrator = new Orchestrator({
      sandbox,
      sessionId: currentSessionId,
      apiKey,
      embeddingProvider,
      maxParallel: 3,
      // 角色表 / 门禁 / 验证 / 工具 全部由能力提供（orchestrator 不再写死 coding 角色）
      roles: capability.roles,
      capabilityId: capability.id,
      verifyPhase: capability.verifyPhase,
      extraRoleTools: capability.extraRoleTools
        ? (role) => capability.extraRoleTools!(role, capabilityContext)
        : undefined,
      emit: onOrchestratorEvent,
      gateVerify: capability.gateVerify
        ? (report) => capability.gateVerify!(report, capabilityContext)
        : undefined,
      testGate: capability.verify
        ? (vctx) => capability.verify!(capabilityContext, vctx)
        : undefined,
    });
    console.log(
      `[capability] ${capability.id} (${capability.name}) mode=${agentMode} roles=[${Object.keys(capability.roles).join(', ')}]`,
    );
    // tools 字面量类型无 dispatch 属性，沿用 memory_search 的 any 断言注入方式
    (tools as any).dispatch = createDispatchTool(
      async ({ role, tasks, dependsOn }) => {
        // 批量派发：同步等待全部子 Agent 完成 + 门禁
        return orchestrator!.dispatchBatch(role, tasks, dependsOn);
      },
      { roles: Object.keys(capability.roles) },
    );
    // 首次规划：3 planner 并行 + 交叉评分 + 选平均最高（仅支持 plan 的能力 + 非快速模式）
    if (agentMode !== 'fast' && capability.supportsPlan) {
      (tools as any).plan = createPlanTool(
        (task) => orchestrator!.planWithConsensus(task),
      );
    }
  } else {
    // ── Prompt Agent（admin 创建）：persona + 方法论 + skills + registry 绑定的 tools ──
    promptAgentRuntime = await buildPromptAgentRuntime(routedAgent, {
      sandbox,
      publishArtifact,
    });
    systemPrompt =
      promptAgentRuntime.systemPrompt +
      (ctx.summary ? `\n\n## 历史上下文摘要\n${ctx.summary}` : '');
    // 用 registry 绑定的 tools 替换默认的 read_skill
    for (const k of Object.keys(tools)) delete tools[k];
    Object.assign(tools, promptAgentRuntime.tools);
    console.log(
      `[prompt-agent] ${routedAgent.slug}: tools=[${Object.keys(promptAgentRuntime.tools).join(', ')}] model=${promptAgentRuntime.modelId}`,
    );
  }

  // 上下文被压缩时注入记忆检索工具（回忆早期历史）
  if (ctx.compressed) {
    (tools as any).memory_search = createMemorySearchTool(
      contextManager.search.bind(contextManager),
    );
  }

  // ── 6. 运行 Agent（后台任务模式：断线不中断，状态写 DB） ──
  // 新任务开始：清除该 session 上一次任务的子 Agent 状态（按 session 隔离）
  await clearAgentTasks(currentSessionId).catch((e) =>
    console.error('[db agent] 清除失败:', e.message),
  );
  // 标记任务开始
  await taskManager.start(currentSessionId).catch((e) =>
    console.error('[task] start 失败', e.message),
  );

  const sseStream = runAgent({
    input: {
      sandbox,
      sessionId: currentSessionId,
      startSequence: sequence + 1,
      sandboxCreated,
      meta: {
        mode: agentMode,
        capability: capability?.id ?? null,
        agent: routedAgent.slug,
        agentVersion: routedAgent.version,
      },
    },
    messages: ctx.messages,
    systemPrompt,
    tools,
    apiKey,
    agentId: 'main',
    agentRole: 'main',
    modelId: capability
      ? resolveModelId({ capabilityId: capability.id, role: 'main' })
      : promptAgentRuntime!.modelId,
    // Agent 版本可配置的 step 上限（不设走 runAgent 默认 100）
    maxSteps: routedAgent.config.limits?.maxSteps,
    // 主 Agent 生命周期 hooks（验收/错误记录）
    hooks: {
      onComplete: async ({ summary, rounds }) => {
        // 最终总结 = 最后一轮完整文本（去 round 前缀，作为 QQ 通知正文）
        const lastText = rounds[rounds.length - 1]?.text?.trim() ?? '';
        finalSummary = lastText || summary;
        console.log(`[main-agent] 任务完成，摘要: ${summary.slice(0, 200)}`);
      },
      onError: ({ error, roundIndex }) => {
        console.error(`[main-agent] 第 ${roundIndex} 轮出错:`, error.message);
      },
    },
    context: {
      onPersist: createPersistCallback(
        currentSessionId,
        sandbox.sandboxId,
        (async (input: any) => {
          const msg = await insertMessage(input);
          contextManager.onMessagePersisted(msg as any).catch((e) =>
            console.error('[memory vectorize] 异步向量化失败:', e),
          );
          return msg;
        }) as any,
      ),
      onFinish: (status) => {
        const finalStatus = shouldKill ? 'killed' : 'paused';
        const taskFinal = status === 'error' ? 'failed' : 'completed';
        // 更新内存 + DB 任务状态（后台任务模式，进程重启后可从 DB 恢复）
        taskManager.finish(currentSessionId, taskFinal).catch((e) =>
          console.error('[task] finish 失败', e.message),
        );
        updateSession(currentSessionId, {
          status: finalStatus,
          sandboxId: shouldKill ? undefined : sandbox?.sandboxId,
          taskStatus: taskFinal,
        }).catch((e) => console.error('[db session update]', e.message));

        // 任务结束 → 通过 QQ 机器人发送通知（主动消息）
        const qqOpenid = qqBotOpenid || process.env.QQ_BOT_OPENID;
        if (qqOpenid) {
          console.log('[qq-bot] 发送通知:', {
            openid: qqOpenid,
            openidSource: qqBotOpenid ? '请求头(前端localStorage)' : '环境变量',
            appId: qqBotAppId || process.env.QQ_BOT_APP_ID,
            appIdSource: qqBotAppId ? '请求头(前端localStorage)' : '环境变量',
          });
          // QQ 通知精简：只保留 状态 + 简短摘要 + 验证地址（最终总结通常很长）
          const content = buildQqTaskMessage(status === 'error' ? 'error' : 'done', finalSummary);
          const qqCreds =
            qqBotAppId && qqBotAppSecret
              ? { appId: qqBotAppId, appSecret: qqBotAppSecret }
              : undefined;
          // 记录 outbound 的 ref_idx → session 映射（QQ「引用消息」靠它定位会话）
          const recordOutbound = (resp: any) => {
            const refIdx = resp?.ext_info?.ref_idx;
            if (!refIdx) {
              console.warn('[qq-bot] 发送成功但响应无 ext_info.ref_idx → 无法建立引用映射');
              return;
            }
            console.log(`[qq-bot] outbound ref_idx 已记录 → session ${currentSessionId.slice(0, 8)}`);
            insertQqOutboundMessage({
              refIdx,
              qqMsgId: resp?.id ?? null,
              openid: qqOpenid,
              sessionId: currentSessionId,
              agentSlug: routedAgent?.slug ?? null,
              kind: 'final',
              content,
            }).catch((e) => console.error('[qq-bot] 记录 outbound ref_idx 失败:', e?.message || e));
          };
          // QQ 入站消息触发的任务：优先用被动回复（msg_id + msg_seq）；
          // 被动回复可能过期（60min）或次数超限 → 失败回退主动消息
          if (qqMsgId) {
            sendC2CMessage(qqOpenid, content, qqCreds, {
              msgId: qqMsgId,
              msgSeq: qqMsgSeq ?? 1,
            })
              .then(recordOutbound)
              .catch((e) => {
                console.error('[qq-bot] 被动回复失败，回退主动消息:', e.message);
                sendC2CMessage(qqOpenid, content, qqCreds)
                  .then(recordOutbound)
                  .catch((e2) => console.error('[qq-bot] 发送通知失败:', e2.message));
              });
          } else {
            sendC2CMessage(qqOpenid, content, qqCreds)
              .then(recordOutbound)
              .catch((e) => console.error('[qq-bot] 发送通知失败:', e.message));
          }
        }
      },
      // 子 Agent 事件实时推送：把 runner 的 push 函数交给 orchestrator 使用
      onLiveEmit: (push) => {
        pushSubEvent = push;
      },
    },
    // 任务真正结束（done/error 后）：收尾子 Agent + 沙箱生命周期。
    // 在后台 Promise 中执行，与 SSE 连接是否断开无关。
    onTaskDone: async (status) => {
      if (orchestrator) {
        try {
          const result = await orchestrator.waitAll();
          if (result.summary) {
            console.log(
              `[orchestrator] 子任务汇总 (passed=${result.passed} timedOut=${result.timedOut}):\n${result.summary}`,
            );
          }
        } catch (e: any) {
          console.error('[orchestrator] waitAll 异常:', e.message);
        }
      }
      console.log(`[api] 后台任务结束 (${status})`, {
        sessionId: currentSessionId.slice(0, 8),
        sandboxId: sandbox?.sandboxId?.slice(0, 12),
      });
      if (sandbox) {
        try {
          if (shouldKill) await sandbox.kill();
          else await sandbox.pause();
        } catch (e: any) {
          console.error('[e2b cleanup]', e.message);
        }
      }
    },
  });

  // 任务已经交给 runAgent（后台 Promise），之后由 onFinish 负责 taskManager.finish
  sessionClaimed = false;

  // SSE 响应（后台任务模式下，此流断开不影响任务继续）
  return new Response(sseStream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
  } catch (err) {
    // 占位后、任务真正启动前抛错 → 释放占位，避免会话一直卡在 running
    if (sessionClaimed) {
      try {
        taskManager.releaseClaim(currentSessionId);
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
}
