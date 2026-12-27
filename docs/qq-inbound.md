# QQ 机器人：接收消息 + 被动回复（2026-12-27）

之前 QQ 只能「任务完成 → 主动发通知」。现在支持**用户私聊机器人 → 触发 Agent → 结果被动回复**。
目前**只处理文字消息**；图片/语音/视频/文件/表情/卡片等会被**规范化并落库保留**（供后续扩展），
当前回复一条「暂不支持」的提示。

## 1. 流程

```
QQ 用户私聊机器人
  → QQ 平台 Webhook POST /api/qqbot/callback  { op:0, t:'C2C_MESSAGE_CREATE', d:{...} }
  → 严格验签（x-signature-ed25519 + x-signature-timestamp）失败 → 401
  → 快速回 200 + 后台 handleQqEvent(payload)   （fire-and-forget）
       ├ 规范化 normalizeC2CMessage(d) → text + parts[]
       ├ 去重：insert qq_messages (id = QQ msg id)，重复推送 → 忽略
       ├ 没有文字（纯图片/语音/表情/卡片/戳一戳…）→ 被动回复「暂不支持」；status=unsupported
       └ 有文字 → 复用该 openid 上次 session（没有就新建）
            ├ 回执：被动回复 seq=1 「收到，正在处理中…」
            └ 内部 POST /api/hello（带 x-qq-bot-openid / x-qq-msg-id / x-qq-msg-seq:2）
                  → 正常 Router → Agent → artifacts…
                  → onFinish：buildQqTaskMessage 精简摘要
                     → sendC2CMessage(openid, content, creds, { msgId, msgSeq:2 })  被动回复
                     → 失败（过期/次数超限）→ 回退主动消息
```

## 2. 消息格式兼容（`src/lib/qq-message.ts`）

`normalizeC2CMessage(d)` → `{ msgId, openid, username, messageType, content, text, parts[], hasNonText, timestamp, raw }`

| QQ 输入 | 规范化为 part | 现在怎么处理 |
|---|---|---|
| 文本（message_type=0） | `{type:'text', text}` | ✅ 交给 Agent |
| 文本里的 `<faceType=1,faceId="1",ext="..."/>` 表情标签 | `{type:'face', raw}` + 分隔出的 text | ⚠️ 有文字就仍处理文字部分 |
| 图片附件（content_type=image/*） | `{type:'image', url, contentType, filename, width, height, size}` | ⛔ 暂不处理，保留在 qq_messages.parts |
| 语音（content_type=voice） | `{type:'voice', url, wavUrl, asrText, contentType, size}` | ⛔ 暂不处理（`asr_refer_text` 已保留） |
| 视频（video/*） | `{type:'video', url, contentType, filename, size}` | ⛔ |
| 其他附件（文件） | `{type:'file', url, filename, contentType, size}` | ⛔ |
| ARK 卡片（message_type=3） | `{type:'ark', arkType, arkName, prompt, fields}` | ⛔ 暂不处理 |
| 引用消息（message_type=103） | 主 `text` + `{type:'quote', content, messageType}`（来自 msg_elements） | ✅ 处理主文字 |
| 戳一戳（message_type=104） | `{type:'nudge', action}` | ⛔ |
| 未知 message_type（101/102…） | `{type:'unknown', messageType, raw}` | ⛔ |

- **有文字就处理文字**（文字+图片混合 → 只把文字交给 Agent；附件 part 仍保留）。
- 纯非文字 → 回复「目前我只支持文字消息（图片等类型已保留记录，后续会支持）」→ `status=unsupported`。
- `summarizeUnsupportedParts(parts)` → "图片、语音、表情…" 用于提示/日志。
- **后续扩展点**：`qq_messages.parts` / `raw` 里已有 url、width/height、`voice_wav_url`、`asr_refer_text`、
  ark fields 等；要加图片理解/语音转写时读出来处理即可，不用改 QQ 接收层。

## 3. 数据库 `qq_messages`（`src/db/schema.ts` + initDb）

| 列 | 说明 |
|---|---|
| `id` (PK) | QQ 消息 id（去重键；被动回复的 msg_id） |
| `event_type` | `C2C_MESSAGE_CREATE` |
| `openid` / `username` | 发送者（author.user_openid / username） |
| `message_type` | 0 文本 / 3 卡片 / 103 引用 / 104 戳一戳 … |
| `text` | 提取出的文字（空 = 非文字） |
| `parts` (JSON) | 规范化 parts[]（含非文字，保留兼容） |
| `raw` (JSON) | 原始 d 对象 |
| `status` | `received` → `processing` → `processed` / `unsupported` / `busy` / `failed` |
| `session_id` | 对应的 Agent 会话（同一 openid 下次复用它续聊） |
| `created_at` / `updated_at` | |

存取函数：`src/lib/qq-inbound-db.ts`（insert onConflictDoNothing → 去重；update status/session；getLatestQqSessionIdForOpenid）。

## 4. 回复规则（QQ 官方）

- **被动回复**：body 带 `msg_id`（= 入站事件 `d.id`）+ `msg_seq`（同一 msg_id 下递增，1..4）；
  60 分钟内有效，每个 msg_id 最多 4 次。
- 本次：回执 seq=1（"收到，正在处理中…"），结果 seq=2（`onFinish` 里 `sendC2CMessage(..., {msgId, msgSeq:2})`）。
- 被动回复失败（过期/超限/去重）→ 回退主动消息（无 msg_id）。
- 主动消息频控：未认证 5/qps & 30/qpm；单关系 20/qpm、每好友每天 1000 条。
- 所以 QQ 场景默认用 **fast 模式**（`QQ_AGENT_MODE=full` 可改）以控制延迟 ≤ 60 分钟窗口。

## 5. 环境变量

| 变量 | 说明 |
|---|---|
| `QQ_BOT_APP_ID` / `QQ_BOT_APP_SECRET` | ✅ 已有（.env.local） |
| `QQ_BOT_SIGN_SECRET` | 回调签名密钥（可省略，回退 `QQ_BOT_APP_SECRET`） |
| `QQ_AGENT_MODE` | 默认 `fast`；设 `full` 走完整评审流程 |
| `QQ_AGENT_BASE_URL` | 内部调用 `/api/hello` 的 base（默认取 callback 请求的 origin，再退回 `http://127.0.0.1:${PORT||3000}`） |

## 6. QQ 开放平台配置（上线时）

1. 回调地址：`https://<你的域名>/api/qqbot/callback`（平台会先发 `op=13` 验证，本代码已实现）。
2. 事件订阅：勾选单聊消息事件 `C2C_MESSAGE_CREATE`（intents `1<<25`）。
3. 签名密钥：平台的「签名密钥」填到 `QQ_BOT_SIGN_SECRET`（或用 AppSecret 也行）。

## 7. 本地验证（不用部署）

- `npm test` → 新增 4 个文件 37 个测试（见 `docs/agent-platform-mvp-tests.md`）。
- 模拟一条带 Ed25519 签名的入站事件（**不需要部署/不需要 QQ 平台**）：
  ```bash
  node scripts/qq-simulate-inbound.mjs "你好，用一句话回复 OK"
  node scripts/qq-simulate-inbound.mjs --image      # 纯图片 → 应回「暂不支持」
  ```
  脚本会用 `.env.local` 里的 QQ_BOT_SIGN_SECRET/QQ_BOT_APP_SECRET 签名，POST 到 localhost:3000 的 callback。
- 真 QQ 平台联调：内网穿透（cloudflared / ngrok）把公网 URL 配到平台回调即可（见聊天记录）。
- 实测（2026-12-27）：模拟文字事件 → 200 验签通过 → `/api/hello` 跑任务 → `qq_messages.status=processed`
  + sessionId；重复发同一 msgId → 忽略；模拟 `--image` → status=unsupported。

## 8. 已知限制 / 后续

- 只处理 **C2C 单聊**；群聊（GROUP_AT_MESSAGE_CREATE）未接。
- 只处理文字；图片/语音等只保留不处理。
- **fire-and-forget 依赖长驻 Node 进程**（`next start`）。若部署到 serverless（响应返回后实例冻结）需改队列。
- 并发保护：同一 session 还在 running → 回「还在处理中」；不同 QQ 用户可并行。
- 会话映射靠 `qq_messages.session_id` 最近一条（同 openid 续聊）。
- 去重靠 DB 主键（多实例安全）；QQ 重复推送同一 msg_id 会被忽略。

## 9. WebSocket 模式（平台「事件订阅与回调地址」选 WebSocket 时）— 2026-12-27 加

只有 IP、没有域名 → 用 **WebSocket 模式**（官方文档：不依赖公网服务器部署，适合个人单机使用）。
此时平台不会打 Webhook，改为由我们的服务**出站**连 QQ 网关。

- 平台设置：QQ 开放平台 → 事件订阅与回调地址 → **WebSocket**。
- 我们这边：`.env.local` 设 `QQ_TRANSPORT=websocket` → 重启 → `src/instrumentation.ts` 的 `register()`
  会在服务器启动时调用 `startQqWsListener()`（`src/lib/qqbot-ws.ts`）。
- 协议（QQ 机器人 API v2）：
  ```
  GET https://api.bot.qq.com/gateway (Authorization: QQBot token) → url
  WebSocket 连上 → 服务端 op=10 Hello(heartbeat_interval)
   → 客户端 op=2 Identify {token:"QQBot <token>", intents:1<<25, shard:[0,1]}
      或重连时 op=6 Resume {token, session_id, seq}
  → op=0 Dispatch：t=READY（记 session_id）/ t=C2C_MESSAGE_CREATE → handleQqEvent(payload)
  → 客户端 op=1 Heartbeat {d: seq}（按 interval）；op=11 ACK 忽略
  → op=7 Reconnect → close 重连；op=9 Invalid Session → 清 session/seq → 重新 Identify
  断线自动重连（退避 3s→…→30s）；token 获取失败也重试（失败不缓存）
  ```
- 入站后的处理与 webhook 完全共用：`handleQqEvent(payload)`（规范化 / 去重 / 非文字 unsupported /
  文字 → /api/hello → onFinish 被动回复 msg_id+msg_seq）。
- 日志：`[qqbot-ws] 已连接 QQ 网关，等待 Hello…` → `[qqbot-ws] READY session=… user=…` →
  `[qqbot-inbound] 收到 C2C 消息 …`。
- 实测：设 `QQ_TRANSPORT=websocket` 重启后已收到 READY（session=ad485e2d, user=remoteAgent）。
  期间本机到 api.bot.qq.com 偶发 `fetch failed`（DNS 为 198.18.x fake-IP）→ 自动重试后连上。
- 单测：`tests/qqbot-ws.test.ts`（6 个，fake WebSocket + fake timers）。
- 备注：session_id/seq 只存在内存，进程重启后重新 Identify 即可（QQ 会重新推 READY）。

## 10. QQ 引用消息 → 对应 session（2026-12-27）

用户「引用」之前某条消息时，QQ 事件：`message_type=103`、`content`=这次的话、`msg_elements[0].content`=被引用原文（截断），
`message_scene.ext` 里有：

```
ref_msg_idx=REFIDX_6Lzi…   ← 被引用消息的索引（== msg_elements[0].msg_idx）
msg_idx=REFIDX_Qr5h…       ← 本条消息自己的索引
```

**目标：引用 → 找到那条历史消息所属的 session**（找到 session，上下文（历史消息/摘要/沙箱）都在里面）。
不额外“沿用上次的 Agent”——Agent 仍由 Router 按当前消息选。

实现：
- `normalizeC2CMessage` 解析 `msg_idx` / `ref_msg_idx` → `msg.msgIdx` / `msg.refMsgIdx`；入库存
  `qq_messages.msg_idx` / `ref_msg_idx`。
- `sendC2CMessage` 现在返回 QQ 响应 `{ id, timestamp, ext_info: { ref_idx } }`；
  `/api/hello` 的 onFinish 发完最终回复后 `insertQqOutboundMessage({ refIdx, sessionId: currentSessionId, agentSlug, kind:'final', content })`
  → 新表 `qq_outbound_messages(ref_idx, qq_msg_id, openid, session_id, agent_slug, kind, content, created_at)`。
- `handleQqEvent`：`msg.refMsgIdx` 存在 → `findSessionByQuoteIndex(refMsgIdx)`：
  1) `qq_outbound_messages.ref_idx` → session
  2) 查不到 → `qq_messages.msg_idx` → session（引用的是用户自己的话）
  命中 → 用这个 session 调 `/api/hello`（优先于「openid 最近 session」）；
  查不到 → 回退 `getLatestQqSessionIdForOpenid` 原逻辑。
- 引用命中的 session 还在 running → 回「还在处理中」（按引用 session 判断）。

限制：上线之前发出的回复没有 ref_idx 记录 → 引用旧消息时查不到 → fallback 最近 session（单个会话时没差别）。
上线后新发出的回复才有 outbound 记录。

## 11. 会话仲裁 Session Arbiter（内核分类服务）— 2026-12-27

设计决定：**不看空闲时间**（可能隔几天/几个月回来续聊）；**引用只映射 session**，Agent 与会话分离
（Router 每轮按当前消息重选 Agent，同一个 session 可以调度不同 Agent）；
上下文到 **95%** 时「可以考虑新会话，但不绝对」，并**提示用户**；旧 session 始终保留。

- 新文件 `src/agent/platform/session-arbiter.ts`（内核分类服务，和 Router 一样只做结构化分类，不是特权 Agent）。
- `src/agent/context.ts` 新增 `getContextUsage(sessionId, pendingPrompt)` / `getContextBudgetTokens()`：
  token 估算 = （断点后的消息 + summary + 本次 prompt）/ 预算 15000（= buildContext 自动压缩阈值）。

### 无引用（或引用未命中）→ decideSession

```
1) lastSession 为空            → new   （rule）
2) 显式命令「新会话/新对话/…」 → new   （rule；handleQqEvent 直接 createSession 空会话并回提示，不跑 Agent）
3) getContextUsage(lastSession, prompt) → ratio（预算 15000）
4) 空 session（messageCount=0 且无 summary） → continue（rule）
5) LLM 分类（deepseek-v4-flash；模型 env SESSION_ARBITER_MODEL || ROUTER_MODEL）：
     输入：上一会话标题/摘要/最近 6 条 user/assistant 文本 + 上下文用量 + 新消息
     输出 JSON：{"action":"continue"|"new","confidence":0..1,"reason":"..."}
     prompt 中注明：不要因为时间久了判 new；≥95% 仅作为倾向参考，明显续聊仍可 continue
6) LLM 不可用 → fallback：ratio ≥ 0.95 → new；否则 continue
```

- `continue` → `/api/hello` 带 lastSession；`new` → 不带 sessionId（由 /api/hello 新建），回执里加
  「（已为你开启新会话，旧会话保留）」。
- 上下文 ≥95% 且继续 → 回执（seq=1）里提示：
  「⚠️ 当前会话上下文已用约 96%（接近上限）。想换话题可以直接说，或回复「新会话」开启新对话（旧会话保留）。」
- 引用命中 → **不走仲裁**（只记一条 method=quote 的决策日志），直接使用被引用的 session。
- Agent 选择不变：RouteRequest 仍按当前 prompt 走 Router；没有“沿用上一个 Agent”。
- 决策日志表 `session_decisions(id, openid, message_id, action, method: rule|llm|fallback|quote,
  confidence, reason, from_session_id, session_id, context_tokens, context_budget, context_ratio, created_at)`。
- 测试：`tests/session-arbiter.test.ts` 14 个 + `tests/qq-inbound.test.ts` 19 个（含仲裁接入）。

## 12. Session 互斥强化（2026-12-27，LlmGate 同期）

- `taskManager.tryClaim(sessionId)` 同步原子占位；`/api/hello` 解析出 session 后立即占位，失败 → **409** `{error:'该会话有任务正在运行，请稍候再试', code:'SESSION_BUSY'}`；占位后任务启动前抛错 → `releaseClaim` 置 aborted。
- QQ 入站：原有 `taskManager.get(targetSession)==='running'` 预检保留（先回 busy）；新增 `/api/hello` 返回 409 的竞态兜底 → 回「上一条消息还在处理中…」（passive seq=2）+ `status=busy`。
- 详见 `docs/llm-gate.md` §5。
