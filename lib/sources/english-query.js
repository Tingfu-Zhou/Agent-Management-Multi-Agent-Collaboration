import { request, VideoSearchError } from './shared.js'

export async function englishQuery(original, options) {
  let query = String(options.englishKeyword ?? original).trim()
  // DSH agents normally supply their own translation. This path is for direct API/CLI use.
  if (!options.englishKeyword && /\p{Script=Han}/u.test(query)) {
    const apiKey = process.env.DEEPSEEK_API_KEY
    if (!apiKey) throw new VideoSearchError('中文主题需要英文检索词', { platform: 'youtube',
      hint: '在 DSH 中由模型自动翻译；独立 CLI 可设置 DEEPSEEK_API_KEY 或传 --youtube-query "English search terms"。' })
    const response = await request(options.fetch ?? globalThis.fetch, 'https://api.deepseek.com/chat/completions', {
      platform: 'youtube', signal: options.signal, method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.VIDEO_SCOUT_TRANSLATION_MODEL || 'deepseek-v4-flash',
        messages: [{ role: 'system', content: 'Translate the supplied topic into one concise English YouTube search query. Preserve names, versions, and constraints. Output only the translated query.' },
          { role: 'user', content: query }] }),
    })
    if (!response.ok) throw Error('英文检索词翻译失败，HTTP ' + response.status)
    const body = await response.json()
    query = String(body?.choices?.[0]?.message?.content ?? '').trim()
  }
  if (!query || /\p{Script=Han}/u.test(query) || /[\r\n]/.test(query)) throw Error('请提供一行完整的英文检索词后重试')
  return query
}
