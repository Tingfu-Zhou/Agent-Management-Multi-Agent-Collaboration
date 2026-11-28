import { cleanText, truncate } from './shared.js'

export function sampleLines(lines, limit = 8) {
  const texts = lines.map(cleanText).filter(Boolean)
  const count = Math.min(limit, texts.length)
  return Array.from({ length: count }, (_, i) => truncate(texts[Math.floor(i * (texts.length - 1) / Math.max(1, count - 1))], 180))
}

// Missing tracks, hidden comments, and site failures stay visible in the report.
export async function collectMaterial(description, readers, signal) {
  const material = [], missing = []
  if (description?.trim()) material.push({ source: '视频详情页简介', text: truncate(cleanText(description), 1600) })
  for (const [source, load] of readers) {
    try {
      const text = (await load())?.trim()
      if (text) material.push({ source, text })
      else missing.push(source + '不可用')
    } catch {
      signal?.throwIfAborted()
      missing.push(source + '读取失败')
    }
  }
  return { material, missing }
}
