// Discovery follows the default, stateless browsing policy in dsh-bili-whale.
// The scorecard is filled by the agents later, after reading the material.
export const WINDOWS = [3, 7, 30, 365, 730, 1095]
export const MIN_VIEWS = 300
export const hasMinimumViews = views => Number.isSafeInteger(views) && views >= MIN_VIEWS
const DAY = 86_400_000
const generic = new Set(['工具', '插件', '教程', '视频', '内容', '分享', '推荐', 'tutorial', 'video'])
const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase()
function matches(text, term) {
  const words = normalize(term).split(/[\s·,，、/]+|与|和|及/).filter(Boolean)
  const field = normalize(text)
  const has = word => /^[a-z0-9_]+$/.test(word)
    ? new RegExp('(?:^|[^a-z0-9_])' + word + '(?:$|[^a-z0-9_])').test(field)
    : field.includes(word)
  const extras = words.filter(word => generic.has(word))
  return words.length && words.filter(word => !generic.has(word)).every(has) && (!extras.length || extras.some(has))
}

function annotate(video, interests, source, now) {
  const evidence = interests.map(term => ({
    term, fields: ['title', 'description', 'tags'].filter(key => matches([video[key]].flat().join(' '), term)),
  })).filter(hit => hit.fields.length)
  const hits = evidence.filter(hit => hit.fields.includes('title')).length
  const seconds = /^\d+(?::\d{2}){1,2}$/.test(video.duration) ? video.duration.split(':').reduce((s, n) => 60 * s + Number(n), 0) : NaN
  const published = Date.parse(video.published)
  const age = (now - published) / DAY
  const density = video.danmaku > 0 ? 3 * Math.log10(1 + video.danmaku / Math.max(30, seconds)) : 0
  return { ...video, evidence, group: evidence.find(e => e.term === source)?.term || evidence[0]?.term || null,
    tier: Math.floor((4 * hits + density) / 4), age, seconds }
}

function choose(rows, interests) {
  const sorted = [...rows].sort((a, b) => a.window - b.window || b.tier - a.tier || a.tie - b.tie)
  const groups = interests.map(term => sorted.filter(row => row.group === term))
  const chosen = []
  let collections = 0
  function take(group) {
    while (group.length) {
      const row = group.shift()
      if (row.parts > 3 && collections >= 1) continue
      if (row.parts > 3) collections++
      chosen.push(row)
      return
    }
  }
  // At most two per interest, with a first chance for every interest.
  for (let round = 0; round < 2; round++) for (const group of groups) take(group)
  take(sorted.filter(row => !row.group))
  return chosen.slice(0, 3)
}

export async function discover({ interests, search, verify, read, excludes = [], seenUrls = [], signal, now = Date.now(), random = Math.random }) {
  const found = new Set(), checked = new Set(), rows = [], warnings = new Set(), windows = []
  const exploratory = new Map(), failedTerms = new Set()
  const seen = new Set(seenUrls)
  const excluded = v => seen.has(v.url) || excludes.some(term => matches(v.title, term) || matches(v.author, term))
  let successes = 0, lastError
  const target = Math.min(3, 2 * interests.length)

  async function check(video, term) {
    if (excluded(video) || checked.has(video.id) || checked.size >= 40) return
    checked.add(video.id)
    try {
      const details = await verify(video, signal)
      const row = annotate(details, interests, term, now)
      if (excluded(row) || !hasMinimumViews(row.views) || !Number.isFinite(row.seconds) || row.seconds > 7200 ||
          !Number.isFinite(row.age) || row.age < -1 || row.age > 1095) return
      rows.push({ ...row, window: WINDOWS.find(w => row.age <= w), tie: random() })
    } catch (error) {
      signal?.throwIfAborted()
      warnings.add('元信息核验失败：' + error.message)
    }
  }

  for (const days of WINDOWS) {
    const minAgeDays = windows.at(-1) ?? 0
    windows.push(days)
    const pools = []
    for (const term of interests) {
      if (failedTerms.has(term)) continue
      try {
        const result = await search(term, { days, minAgeDays, now, limit: 12, order: 'newest', signal })
        successes++
        const pool = []
        for (const video of result.videos) {
          found.add(video.id)
          // Data API results can already contain the verified statistics for the whole batch.
          if (video.detailVerified && !hasMinimumViews(video.views)) continue
          const row = annotate(video, interests, term, now)
          if (row.group) pool.push(row)
          else if (!exploratory.has(row.id)) exploratory.set(row.id, { row, term })
        }
        pools.push({ term, items: pool.sort((a, b) => (a.age - b.age) || b.tier - a.tier) })
      } catch (error) {
        signal?.throwIfAborted()
        failedTerms.add(term)
        lastError = error
        warnings.add('检索「' + term + '」失败：' + error.message)
      }
    }
    if (!successes) throw lastError
    for (let i = 0; i < 12 && checked.size < 40; i++) {
      for (const { term, items } of pools) if (items[i]) await check(items[i], term)
      const matched = choose(rows.filter(row => row.window <= days), interests)
      if (matched.filter(row => row.group).length >= target) break
    }
    const matches = choose(rows.filter(row => row.window <= days), interests)
    if (matches.filter(row => row.group).length >= target || checked.size >= 40 || failedTerms.size === interests.length) break
  }
  // Full descriptions can turn an apparent exploration item into a genuine interest hit.
  const inspected = new Map()
  for (const { row, term } of exploratory.values()) {
    if (checked.size >= 40) break
    if ((inspected.get(term) ?? 0) >= 2) continue
    inspected.set(term, (inspected.get(term) ?? 0) + 1)
    await check(row, term)
  }
  const lastWindow = windows.at(-1)
  const selected = choose(rows.filter(row => row.window <= lastWindow), interests)
  const videos = []
  for (const v of selected) {
    const { age, seconds, tier, tie, ...video } = v
    const material = await read(video, signal)
    const { tracks, detailVerified, cid, aid, cover, ...publicVideo } = video
    videos.push(Object.fromEntries(Object.entries({ ...publicVideo, description: publicVideo.description?.slice(0, 220), ...material })
      .filter(([, value]) => value !== undefined)))
  }
  return { found: found.size, checked: checked.size, windows, warnings: [...warnings], videos }
}
