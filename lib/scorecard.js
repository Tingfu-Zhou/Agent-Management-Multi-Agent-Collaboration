import { canonicalVideoUrl, md, PLATFORM_LABEL } from './report-render.js'
import { hasMinimumViews, MIN_VIEWS } from './selection.js'

export const DIMENSIONS = ['信息密度', '偏好交集', '新颖度', '情绪价值', '表达质量']
export const MIN_SCORE = 13

export function compare(batches, assessments) {
  const known = new Map(batches.flatMap(b => b.videos.map(v => [v.url, v])))
  if (!Array.isArray(assessments) || assessments.length !== known.size) throw Error('请逐条评估这批入围视频，材料不足也须列出原因')
  const rows = assessments.map(a => {
    const url = canonicalVideoUrl(a?.url)
    const video = known.get(url)
    if (!video) throw Error('重复或未在本批入围的链接：' + String(a?.url))
    known.delete(url)
    if (!hasMinimumViews(video.views)) {
      return { video, reason: '未能确认播放量达到 ' + MIN_VIEWS + ' 次', total: null }
    }
    const reason = typeof a.reason === 'string' && a.reason.trim()
    if (!reason) throw Error('每条候选需要评估依据')
    if (a.scores === undefined) return { video, reason, total: null }
    if (!Array.isArray(a.scores) || a.scores.length !== 5 || a.scores.some(n => !Number.isInteger(n) || n < 0 || n > 4)) throw Error('评分卡需要五个 0–4 的整数')
    const source = video.material[a.materialIndex - 1]
    if (!Number.isInteger(a.materialIndex) || !source) throw Error('打分必须引用该视频实际读到的材料编号 M1、M2…（传整数）')
    return { video, reason, source, scores: a.scores, total: a.scores.reduce((sum,n) => sum+n, 0) }
  })
  // Stable sort preserves the manager's comparative preference for ties.
  rows.sort((a,b) => (b.total ?? -1) - (a.total ?? -1))
  const winner = rows[0]?.total >= MIN_SCORE ? rows[0] : null
  return { rows, winner }
}

export function scoredReport(keyword, batches, { rows, winner }, notes) {
  const lines = ['# 「' + md(keyword) + '」视频推荐', '', '## 综合结论', '']
  if (winner) {
    const v = winner.video
    lines.push('### 1. [' + md(v.title) + '](' + v.url + ')', '',
      PLATFORM_LABEL[v.platform] + ' · ' + md(v.author) + ' · ' + md(v.duration) + ' · ' + winner.total + '/20', '',
      md(winner.reason))
  } else {
    lines.push(rows.some(r => r.total !== null) ? '本轮最高分 ' + rows[0].total + '/20，未达到 13 分推荐门槛。' : '本轮没有满足条件且材料足以评分的视频。')
  }
  lines.push('', '## 候选对照', '', '| 视频 | 播放量 | ' + DIMENSIONS.join(' | ') + ' | 总分 | 评估依据 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const row of rows) {
    const views = Number.isSafeInteger(row.video.views) ? row.video.views.toLocaleString('en-US') : '—'
    lines.push('| [' + md(row.video.title) + '](' + row.video.url + ') | ' + views + ' | ' + (row.scores ?? Array(5).fill('—')).join(' | ') +
      ' | ' + (row.total ?? '未评分') + ' | ' + md(row.reason) + ' |')
  }
  lines.push('', '## 检索与材料', '')
  for (const b of batches) {
    lines.push('### ' + PLATFORM_LABEL[b.platform], '', '实际检索词：' + b.queries.map(md).join(' / ') +
      '。时间窗（天）：' + b.windows.join('、') + '。检索到 ' + b.found + ' 条，核验尝试 ' + b.checked + ' 条，入围 ' + b.videos.length + ' 条。', '')
    for (const v of b.videos) {
      const row = rows.find(r => r.video.url === v.url)
      lines.push('- [' + md(v.title) + '](' + v.url + ') · ' + (v.evidence.length ? v.evidence.map(e => md(e.term) + ' (' + e.fields.join('/') + ')').join('、') : '探索名额'))
      if (row?.source) lines.push('  - ' + md(row.source.source) + '：' + md(row.source.text))
      if (v.missing.length) lines.push('  - ' + v.missing.map(md).join('；'))
    }
    for (const w of b.warnings) lines.push('- ' + md(w))
    lines.push('')
  }
  if (notes) lines.push('## 备注', '', md(notes), '')
  return lines.join('\n')
}
