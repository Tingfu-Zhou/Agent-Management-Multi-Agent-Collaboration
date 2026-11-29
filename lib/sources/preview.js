import { request } from './shared.js'

// DSH can route the two subagents to different models. Attach a preview only on
// a route that accepts images, and keep signed URLs and raw bytes out of reports.
export async function previewStore(ctx, exec) {
  try {
    const store = ctx.get?.('attachments')
    const llm = ctx.get?.('llm')
    if (!store?.saveImage || !llm?.resolveModelInfo) return null
    const agent = exec?.agent
    const route = agent?.session?.requestHeader?.()?.config ?? {}
    const provider = route.provider ?? agent?.options?.provider
    const model = route.model ?? agent?.options?.model
    if (!model || !provider) return null
    const info = await llm.resolveModelInfo(provider, model, exec.signal)
    return info.inputModalities?.includes('image') ? store : null
  } catch {
    exec?.signal?.throwIfAborted()
    return null
  }
}

export async function appendPreview(material, load, store, options, platform, signal) {
  if (!store) return material
  try {
    const { url: raw, source } = await load()
    const url = new URL(raw, platform === 'youtube' ? 'https://i.ytimg.com' : 'https://i0.hdslb.com')
    if (url.protocol !== 'https:' || !/(^|\.)(hdslb\.com|biliimg\.com|ytimg\.com)$/.test(url.hostname)) throw Error('预览图地址无效')
    const cap = Math.min(2 * 1024 * 1024, store.imageLimits.maxImageBytes, Math.floor(store.imageLimits.maxMessageImageBytes / 3))
    const response = await request(options.fetch ?? globalThis.fetch, url, { platform, signal, redirect: 'error' })
    const mediaType = response.headers.get('content-type')?.split(';')[0]
    if (!response.ok || !['image/jpeg', 'image/webp', 'image/png'].includes(mediaType)) throw Error('预览图不可用')
    let length = 0
    const chunks = []
    for await (const chunk of response.body) {
      length += chunk.length
      if (length > cap) throw Error('预览图过大')
      chunks.push(chunk)
    }
    const attachment = await store.saveImage({ data: Buffer.concat(chunks), mediaType })
    material.material.push({ source, text: '见本条候选所附静态预览图。', attachment })
  } catch {
    signal?.throwIfAborted()
    material.missing.push('画面预览不可用')
  }
  return material
}
