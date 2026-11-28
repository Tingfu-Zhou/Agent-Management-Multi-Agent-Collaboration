/**
 * 两个检索工具（bilibili_search / youtube_search）共用的工具定义。
 *
 * 这里直接按 DSH 的原始 ToolDefinition 形状写（name / description / parameters / output / execute），
 * 不 import 宿主的任何包 —— 所以插件零依赖，`dsh plugin add` 之后不用再装别的东西。
 */
import { formatCount } from './sources/shared.js'
import { recordBatch, runKeyOf } from './run-store.js'
import { previewStore } from './sources/preview.js'
import { discover } from './selection.js'
import { canonicalVideoUrl, PLATFORM_LABEL } from './report-render.js'

const ORDER_LABEL = { relevance: '综合', views: '播放量', newest: '最新发布' }

/** 把一条视频渲染成给模型看的几行文字。 */
export function renderVideo(video, index) {
  const stats = [
    video.author && `${video.platform === 'bilibili' ? 'UP主' : '频道'}：${video.author}`,
    typeof video.views === 'number' && `播放：${formatCount(video.views)}`,
    typeof video.danmaku === 'number' && `弹幕：${formatCount(video.danmaku)}`,
    video.duration && `时长：${video.duration}`,
    video.published && `发布：${video.published}`,
  ].filter(Boolean)
  return [
    `${index + 1}. ${video.title}`,
    `   链接：${video.url}`,
    stats.length ? `   ${stats.join('｜')}` : '',
    video.description ? `   简介：${video.description}` : '',
    video.tags?.length ? `   标签：${video.tags.join('、')}` : '',
  ].filter(Boolean).join('\n')
}

/** 把一次检索的结果渲染成给模型看的文本。 */
export function renderSearchResult(result) {
  const label = PLATFORM_LABEL[result.platform] ?? result.platform
  if (!result.videos.length) {
    return `${label}没有检索到「${result.keyword}」相关的视频。可以换一个更常见的说法再检索一次。`
  }
  return [
    `${label}「${result.keyword}」检索结果，共 ${result.videos.length} 条（排序：${ORDER_LABEL[result.order] ?? result.order}）：`,
    '',
    result.videos.map(renderVideo).join('\n\n'),
  ].join('\n')
}

export function createSearchTool(ctx, { name, platform, search, verify, read }, options) {
  const english = platform === 'youtube'
  return {
    name,
    description: '按兴趣与新鲜度分档查找、核验并读取最多三条视频的公开材料。' +
      (english ? '先把中文和中英混合主题完整译为英文检索词。' : '使用用户的原始主题。'),
    parameters: {
      type: 'object', additionalProperties: false, required: ['keyword'],
      properties: {
        keyword: { type: 'string', description: '用户的原始主题。' },
        excludeTerms: { type: 'array', items: { type: 'string' }, description: '仅填用户明确排除的主题或作者（平台语言）。' },
        seenUrls: { type: 'array', items: { type: 'string' }, description: '仅填用户明确已看、收藏或不想再次推荐的视频链接。' },
        queries: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string' },
          description: (english ? '必须使用英文，包括首次请求；保留型号与限定词。' : '按原意给出检索词。') + '单主题用一个短语；只有多项独立兴趣才拆开。' },
      },
    },
    output: {
      schema: { type: 'object', properties: {
        batchId: { type: 'string' }, platform: { type: 'string' }, keyword: { type: 'string' },
        queries: { type: 'array', items: { type: 'string' } }, found: { type: 'integer' },
        checked: { type: 'integer' }, windows: { type: 'array', items: { type: 'integer' } },
        warnings: { type: 'array', items: { type: 'string' } }, videos: { type: 'array', items: { type: 'object' } },
      } },
      render: (_args, b) => [{ type: 'text', text: [
        PLATFORM_LABEL[platform] + ' 批次 ' + b.batchId,
        '原主题：' + b.keyword + '；实际检索：' + b.queries.join(' / '),
        '窗口（天）：' + b.windows.join('/') + '；检索到 ' + b.found + ' 条；入围 ' + b.videos.length + ' 条。',
        ...b.warnings, ...b.videos.map((v, i) => [
          renderVideo(v, i),
          '   命中：' + (v.evidence.map(e => e.term + ' (' + e.fields.join('/') + ')').join('；') || '探索名额'),
          ...v.material.map((m, j) => '   M' + (j+1) + ' ' + m.source + '：' + m.text),
          ...v.missing,
        ].join('\n')),
      ].join('\n\n') }, ...b.videos.flatMap(v => v.material.flatMap((m, i) => m.attachment ? [
        { type: 'text', text: v.title + ' · M' + (i + 1) + ' ' + m.source },
        { type: 'image', attachment: m.attachment },
      ] : []))],
    },
    timeoutMs: 600_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const keyword = args?.keyword?.trim()
      if (!keyword) throw Error(name + ': 参数 keyword 必须是非空字符串')
      const terms = args.queries ?? [keyword]
      if (!Array.isArray(terms) || !terms.length || terms.length > 6 || terms.some(t => typeof t !== 'string' || !t.trim())) throw Error('请给 1–6 个非空检索词')
      const queries = [...new Set(terms.map(t => t.trim()))]
      if (english && queries.some(t => /\p{Script=Han}/u.test(t))) throw Error('请在 queries 中提供完整英文译词后重试，尚未请求 YouTube')
      let result
      try {
        const readOptions = { ...options, previewStore: await previewStore(ctx, exec) }
        result = await discover({ interests: queries, signal: exec?.signal, excludes: args.excludeTerms ?? [],
          seenUrls: (args.seenUrls ?? []).map(canonicalVideoUrl).filter(Boolean),
          search: (term, opts) => search(term, { ...options, ...opts }),
          verify: (v, signal) => verify(v, options, signal), read: (v, signal) => read(v, readOptions, signal) })
      } catch (e) {
        if (!e.hint || exec?.signal?.aborted) throw e
        throw Error(e.message + ' 建议：' + e.hint, { cause: e })
      }
      const batch = { platform, keyword, queries, ...result }
      return { ...batch, batchId: recordBatch(runKeyOf(ctx, exec), batch) }
    },
  }
}
