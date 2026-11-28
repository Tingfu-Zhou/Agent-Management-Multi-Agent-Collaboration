import { randomUUID } from 'node:crypto'

// All three DSH presets share these short-lived batches. Every report names its
// exact batches so a second topic in the same chat cannot reuse old candidates.
const batches = globalThis[Symbol.for('dsh-video-scout.batches')] ??= new Map()

/**
 * 算出「这次工具调用属于哪个任务」：子 Agent 归到它所在 Agent 树的根，直接对话时就是自己。
 *
 * 两种办法，按宿主版本自动选：
 *   1. 新版 DSH 的 subagents.rootOf(agent) 直接给出根 Agent；
 *   2. 否则顺着会话头里记录的 parentSession 一层层往上找（0.2.2-rc.1 用的是这条路）。
 * @param {object} ctx 插件上下文（用来拿宿主的 subagents / agents 服务；拿不到也没关系）
 * @param {object} [exec] 工具执行上下文（exec.agent 是发起调用的 Agent）
 */
export function runKeyOf(ctx, exec) {
  const agent = exec?.agent
  if (!agent) return 'no-agent'
  const service = (name) => {
    try { return ctx?.get?.(name) } catch { return undefined }
  }
  try {
    const root = service('subagents')?.rootOf?.(agent)
    if (root?.id) return String(root.id)
  } catch {
    // 这个 Agent 不归 subagents 管（例如用户直接和它对话）：继续用会话血缘判断
  }
  let rootId = String(agent.id ?? 'no-agent')
  const seen = new Set([rootId])
  let parentId = agent.session?.header?.parentSession
  while (parentId !== undefined && parentId !== null && !seen.has(String(parentId))) {
    rootId = String(parentId)
    seen.add(rootId)
    let parent
    try { parent = service('agents')?.get?.(parentId) } catch { parent = undefined }
    parentId = parent?.session?.header?.parentSession
  }
  return rootId
}

export function recordBatch(runKey, batch) {
  const now = Date.now()
  for (const [id, entry] of batches) if (now - entry.at > 6 * 3600000) batches.delete(id)
  const id = randomUUID()
  batches.set(id, { runKey, at: now, batch })
  while (batches.size > 100) batches.delete(batches.keys().next().value)
  return id
}

export function loadBatches(runKey, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 2) throw Error('需要本轮成功检索的 1–2 个批次号')
  const result = ids.map(id => {
    const entry = batches.get(id)
    if (entry?.runKey !== runKey || Date.now() - entry.at > 6 * 3600000) throw Error('找不到本次会话的检索批次，请重新检索')
    return entry.batch
  })
  if (new Set(result.map(b => b.platform)).size !== result.length) throw Error('同一平台只能提交一个批次')
  return result
}
