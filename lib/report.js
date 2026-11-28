import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadBatches, runKeyOf } from './run-store.js'
import { DIMENSIONS, compare, scoredReport } from './scorecard.js'
import { reportFileName } from './report-render.js'

export const name = 'video-scout-report'
export const inject = ['tools']

/** 会话的工作目录：优先问宿主的 workingDirectory 服务，问不到就用进程的当前目录。 */
async function sessionCwd(ctx, exec) {
  try {
    const cwd = exec?.agent ? await ctx.get?.('workingDirectory')?.ensure?.(exec.agent, exec.signal) : undefined
    if (typeof cwd === 'string' && cwd) return cwd
  } catch (error) {
    if (exec?.signal?.aborted) throw error
  }
  return process.cwd()
}

export function createReportTool(ctx, config = {}) {
  const dir = typeof config.dir === 'string' && config.dir.trim() ? config.dir.trim() : 'video-scout'
  if (path.isAbsolute(dir) || dir.split(/[\\/]/).includes('..')) throw Error('video-scout-report: dir 必须是工作目录内的相对路径')
  return {
    name: 'save_video_report',
    description: '把本轮成功检索的批次和全部入围候选的评估写成 Markdown。工具核验来源、计算总分，只推荐达到 13/20 的第一名。允许零推荐。',
    parameters: {
      type: 'object', additionalProperties: false, required: ['keyword', 'batchIds', 'assessments'],
      properties: {
        keyword: { type: 'string', description: '原始主题' },
        batchIds: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string' }, description: '两个平台本轮成功的批次号，空结果也应传入。' },
        assessments: { type: 'array', description: '每个入围视频一项，同分时优先列出更贴合需求、材料更充分的一项。',
          items: { type: 'object', additionalProperties: false, required: ['url', 'reason'], properties: {
            url: { type: 'string' }, reason: { type: 'string', description: '具体比较依据；材料不足或不符合要求时说明并省略 scores。' },
            scores: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'integer', minimum: 0, maximum: 4 },
              description: '依次为' + DIMENSIONS.join('、') + '。' },
            materialIndex: { type: 'integer', minimum: 1, description: '评分依据的材料编号，例如 M2 传 2。' },
          } } },
        notes: { type: 'string', description: '平台失败、用户偏好或材料的限制。' },
      },
    },
    output: {
      schema: { type: 'object', properties: { path: { type: 'string' }, picks: { type: 'array', items: { type: 'object' } },
        candidateCount: { type: 'integer' }, listedCount: { type: 'integer' } } },
      render: (_args, v) => [{ type: 'text', text: ['推荐文档已保存：' + v.path,
        ...v.picks.map(p => '1. ' + p.title + ' ' + p.url), v.picks.length ? '' : '本轮无推荐',
        '请用 present 交付文档。'].filter(Boolean).join('\n') }],
    },
    timeoutMs: 30_000,
    async execute(args, exec) {
      const keyword = args?.keyword?.trim()
      if (!keyword) throw Error('save_video_report: 参数 keyword 必须是非空字符串')
      const batches = loadBatches(runKeyOf(ctx, exec), args.batchIds)
      const comparison = compare(batches, args.assessments)
      const file = path.join(await sessionCwd(ctx, exec), dir, reportFileName(keyword, new Date()))
      exec?.signal?.throwIfAborted()
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, scoredReport(keyword, batches, comparison, args.notes), 'utf8')
      const v = comparison.winner?.video
      return { path: file, picks: v ? [{ platform: v.platform, title: v.title, url: v.url }] : [],
        candidateCount: batches.reduce((sum,b) => sum+b.found, 0), listedCount: comparison.rows.length }
    },
  }
}
export function apply(ctx, config) {
  ctx.tools.register(createReportTool(ctx, config))
}
