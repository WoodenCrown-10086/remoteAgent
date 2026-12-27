#!/usr/bin/env node
/** 本地调试：打印最近几条 qq_messages（无需引号转义） */
import Database from 'better-sqlite3';

const db = new Database('./data/code-agent.db', { readonly: true });
const rows = db
  .prepare(
    'select id,status,session_id,message_type,text,msg_idx,ref_msg_idx,substr(parts,1,260) parts,created_at from qq_messages order by created_at desc limit 8',
  )
  .all();
const outboundCount = db
  .prepare("select count(*) c from sqlite_master where type='table' and name='qq_outbound_messages'")
  .get().c
  ? db.prepare('select count(*) c from qq_outbound_messages').get().c
  : 'no-table';
const outbound = outboundCount
  ? db
      .prepare(
        'select ref_idx,qq_msg_id,session_id,agent_slug,kind,substr(content,1,120) content,created_at from qq_outbound_messages order by created_at desc limit 5',
      )
      .all()
  : [];
let decisions = [];
try {
  decisions = db
    .prepare(
      'select action,method,confidence,substr(reason,1,80) reason,from_session_id,session_id,context_tokens,context_budget,context_ratio,message_id,created_at from session_decisions order by created_at desc limit 8',
    )
    .all();
} catch {
  decisions = 'no-table';
}
console.log(
  JSON.stringify(
    { count: db.prepare('select count(*) c from qq_messages').get().c, outboundCount, rows, outbound, decisions },
    null,
    2,
  ),
);
