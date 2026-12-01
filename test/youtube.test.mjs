import test from 'node:test'
import assert from 'node:assert/strict'
import { searchYouTube, verifyYouTube, extractVideos, parseInitialData, parseIsoDuration } from '../lib/sources/youtube.js'
import { discover } from '../lib/selection.js'
import { VideoSearchError, parseCount } from '../lib/sources/shared.js'
import { fixture, fakeFetch } from './helpers.mjs'

test('免 Key 检索：POST InnerTube，只取普通视频并归一化', async () => {
  const fetch = fakeFetch({ '/youtubei/v1/search': fixture('youtube-innertube.json') })
  const result = await searchYouTube('machine learning', { fetch, apiKey: '' })

  assert.equal(fetch.calls.length, 1)
  const call = fetch.calls[0]
  assert.equal(call.method, 'POST')
  assert.equal(new URL(call.url).origin, 'https://www.youtube.com')
  const body = JSON.parse(call.body)
  assert.equal(body.query, 'machine learning')
  assert.equal(body.params, 'EgIQAQ%3D%3D', '带「只要视频」过滤器')
  assert.equal(body.context.client.clientName, 'WEB')

  assert.equal(result.via, 'innertube')
  assert.deepEqual(result.videos.map((v) => v.id), ['aircAruvnKk', 'i_LwzRVP7bg', 'ukzFI9rgwfU', 'Gv9_4yMHFhI', 'LIVEstrm00A'])
  assert.deepEqual(result.videos[0], {
    platform: 'youtube',
    id: 'aircAruvnKk',
    title: 'But what is a neural network? | Deep learning chapter 1',
    url: 'https://www.youtube.com/watch?v=aircAruvnKk',
    author: '3Blue1Brown',
    views: 21345678,
    duration: '18:40',
    published: '8年前',
    description: 'What are the neurons, why are there layers, and what is the math underlying it?',
  })
  assert.equal(result.videos[1].description, 'Learn Machine Learning in a way that is accessible to absolute beginners.')
  assert.equal(result.videos[3].views, 1200000, '英文缩写的播放量也能解析')
  assert.equal(result.videos[4].duration, '直播中')
})

test('广告、Shorts 货架、推荐货架、频道都被跳过', () => {
  const ids = extractVideos(fixture('youtube-innertube.json')).map((v) => v.id)
  assert.equal(ids.length, 6)
  assert.ok(!ids.includes('SHELFvide01'))
})

test('页面结构变化时退化为全树查找', () => {
  const odd = { contents: { somethingNew: { list: [{ wrapper: { videoRenderer: { videoId: 'abcdefghijk', title: { simpleText: 'T' } } } }] } } }
  assert.deepEqual(extractVideos(odd).map((v) => v.id), ['abcdefghijk'])
  assert.deepEqual(extractVideos({}), [])
})

test('InnerTube 失败时退回解析搜索结果页', async () => {
  const data = fixture('youtube-innertube.json')
  const html = `<html><script>var ytInitialData = ${JSON.stringify(data)};</script><script>var x = "}";</script></html>`
  const fetch = fakeFetch({ '/youtubei/v1/search': () => new Response('nope', { status: 403 }), '/results': html })
  const result = await searchYouTube('机器学习', { fetch, apiKey: '', englishKeyword: 'machine learning', limit: 3, order: 'views' })
  assert.equal(result.videos.length, 3)
  const page = new URL(fetch.calls[1].url)
  assert.equal(page.searchParams.get('search_query'), 'machine learning')
  assert.equal(page.searchParams.get('sp'), 'CAMSAhAB')
})

test('免 Key 检索不支持按发布时间排序：退回综合排序，并在结果里如实标明', async () => {
  const fetch = fakeFetch({ '/youtubei/v1/search': fixture('youtube-innertube.json') })
  const result = await searchYouTube('x', { fetch, apiKey: '', order: 'newest' })
  assert.equal(result.order, 'relevance')
  assert.equal(JSON.parse(fetch.calls[0].body).params, 'EgIQAQ%3D%3D')
})

test('ytInitialData 的解析能处理字符串里的花括号和转义', () => {
  const html = 'x window["ytInitialData"] = {"a":"}\\"{","b":{"c":1}};</script>'
  assert.deepEqual(parseInitialData(html), { a: '}"{', b: { c: 1 } })
  assert.equal(parseInitialData('<html>no data</html>'), null)
})

test('两条路都失败时报错并提示代理 / API Key', async () => {
  const fetch = fakeFetch({ '/youtubei/v1/search': () => new Response('', { status: 429 }), '/results': () => new Response('', { status: 429 }) })
  await assert.rejects(searchYouTube('x', { fetch, apiKey: '' }), (error) => {
    assert.ok(error instanceof VideoSearchError)
    assert.match(error.message, /InnerTube HTTP 429；结果页 HTTP 429/)
    assert.match(error.hint, /HTTPS_PROXY/)
    return true
  })
})

test('配了 API Key 就走官方 Data API，并补齐播放量与时长', async () => {
  const fetch = fakeFetch({ '/search?': fixture('youtube-data-search.json'), '/videos?': fixture('youtube-data-videos.json') })
  const result = await searchYouTube('machine learning', { fetch, apiKey: 'TEST_KEY', limit: 2, order: 'views' })
  const newest = await searchYouTube('machine learning', { fetch, apiKey: 'TEST_KEY', order: 'newest' })
  assert.equal(newest.order, 'newest')
  assert.equal(new URL(fetch.calls[2].url).searchParams.get('order'), 'date', 'Data API 支持按发布时间排序')

  assert.equal(result.via, 'data-api')
  const search = new URL(fetch.calls[0].url)
  assert.equal(search.origin + search.pathname, 'https://www.googleapis.com/youtube/v3/search')
  assert.equal(search.searchParams.get('type'), 'video')
  assert.equal(search.searchParams.get('maxResults'), '2')
  assert.equal(search.searchParams.get('order'), 'viewCount')
  assert.equal(new URL(fetch.calls[1].url).searchParams.get('id'), 'aircAruvnKk,i_LwzRVP7bg')
  assert.deepEqual(result.videos[1], {
    platform: 'youtube',
    id: 'i_LwzRVP7bg',
    title: 'Machine Learning for Everybody – Full Course',
    url: 'https://www.youtube.com/watch?v=i_LwzRVP7bg',
    author: 'freeCodeCamp.org',
    views: 9876543,
    duration: '3:53:53',
    published: '2022-09-26',
    description: 'Learn Machine Learning in a way that is accessible to absolute beginners.',
  })
})

test('Data API 报错时不泄露 Key', async () => {
  const fetch = fakeFetch({
    '/search?': () => new Response(JSON.stringify({ error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } }), { status: 403 }),
  })
  await assert.rejects(searchYouTube('x', { fetch, apiKey: 'SECRET_KEY_123' }), (error) => {
    assert.match(error.message, /HTTP 403（quotaExceeded）/)
    assert.ok(!error.message.includes('SECRET_KEY_123') && !error.hint.includes('SECRET_KEY_123'))
    return true
  })
})

test('Data API 推荐在近期结果不达标时检索更早区间，只读取达标视频', async () => {
  const now = Date.UTC(2026, 6, 10, 12)
  const day = 86400000
  const date = age => new Date(now - age * day).toISOString()
  const counts = new Map([['new________', '47'], ['hidden_____', undefined],
    ['older______', '300'], ['second_____', '520']])
  const snippet = id => ({ title: 'RAG example', publishedAt: date(id === 'older______' || id === 'second_____' ? 5 : 1) })
  const windows = []
  const fetch = fakeFetch({
    '/search?': ({ url }) => {
      const params = new URL(url).searchParams
      const before = params.get('publishedBefore')
      windows.push([params.get('publishedAfter'), before])
      const ids = before === date(3) ? ['older______', 'second_____'] : ['new________', 'hidden_____']
      return { items: ids.map(id => ({ id: { videoId: id }, snippet: snippet(id) })) }
    },
    '/videos?': ({ url }) => ({ items: new URL(url).searchParams.get('id').split(',').map(id => ({
      id, snippet: snippet(id), statistics: { viewCount: counts.get(id) }, contentDetails: { duration: 'PT5M' },
    })) }),
  })
  const options = { apiKey: 'test', fetch }
  const readIds = []
  const result = await discover({ interests: ['RAG'], now,
    search: (term, opts) => searchYouTube(term, { ...options, ...opts }),
    verify: v => verifyYouTube(v, options),
    read: async v => { readIds.push(v.id); return { material: [], missing: [] } },
  })
  assert.deepEqual(windows, [[date(3), date(0)], [date(7), date(3)]])
  assert.equal(result.found, 4)
  assert.deepEqual(readIds.sort(), ['older______', 'second_____'])
  assert.deepEqual(result.videos.map(v => v.views).sort((a, b) => a - b), [300, 520])
  assert.equal(fetch.calls.length, 4)
})

test('免 Key 检索较早日期段，并优先采用播放页的最新计数', async () => {
  const id = 'abcdefghijk'
  let playerViews = '42'
  const fetch = fakeFetch({
    '/youtubei/v1/search': fixture('youtube-innertube.json'),
    '/watch?': () => 'var ytInitialPlayerResponse = ' + JSON.stringify({
      videoDetails: { videoId: id, viewCount: playerViews },
    }) + ';',
  })
  const options = { fetch, apiKey: '', days: 7, minAgeDays: 3, now: Date.UTC(2026, 6, 10, 12) }
  await searchYouTube('RAG', options)
  assert.equal(JSON.parse(fetch.calls[0].body).query, 'RAG after:2026-07-02 before:2026-07-08')
  assert.equal((await verifyYouTube({ id, views: 900 }, options)).views, 42)
  playerViews = '300'
  assert.equal((await verifyYouTube({ id, views: null }, options)).views, 300)
  playerViews = undefined
  assert.equal((await verifyYouTube({ id, views: 301 }, options)).views, 301)
  assert.equal((await verifyYouTube({ id, views: null }, options)).views, null)
})

test('小工具：ISO 时长与播放量解析', () => {
  assert.equal(parseIsoDuration('PT18M40S'), '18:40')
  assert.equal(parseIsoDuration('PT3H53M53S'), '3:53:53')
  assert.equal(parseIsoDuration('P1DT2S'), '24:00:02')
  assert.equal(parseIsoDuration('oops'), '')
  assert.equal(parseCount('21,345,678次观看'), 21345678)
  assert.equal(parseCount('2134万次观看'), 21340000)
  assert.equal(parseCount('1.2M views'), 1200000)
  assert.equal(parseCount('3.4亿'), 340000000)
  assert.equal(parseCount('无人观看'), null)
  assert.equal(parseCount('--'), null)
})

test('独立检索自动翻译中英混合主题，Data API 只收到英文', async t => {
  const old = process.env.DEEPSEEK_API_KEY
  t.after(() => old === undefined ? delete process.env.DEEPSEEK_API_KEY : (process.env.DEEPSEEK_API_KEY = old))
  process.env.DEEPSEEK_API_KEY = 'test'
  const fetch = fakeFetch({
    '/chat/completions': { choices: [{ message: { content: 'LangGraph for beginners' } }] },
    '/search?': { items: [] },
  })
  const v = await searchYouTube('LangGraph 入门', { fetch, apiKey: 'test' })
  assert.equal(v.keyword, 'LangGraph for beginners')
  assert.equal(fetch.calls.length, 2)
  assert.equal(new URL(fetch.calls[1].url).searchParams.get('q'), 'LangGraph for beginners')
  assert.equal(new URL(fetch.calls[1].url).searchParams.get('relevanceLanguage'), 'en')
  await assert.rejects(searchYouTube('入门', { fetch, englishKeyword: 'still 中文' }), /英文/)
  assert.equal(fetch.calls.length, 2)
})

test('已核实的字幕和可视模型的缩略图分别作为材料；未启用图像时不请求图片', async () => {
  const { readYouTube } = await import('../lib/sources/youtube.js')
  const fetch = fakeFetch({
    '/timedtext': { events: [{segs:[{utf8:'One example.'}]}] },
    'i.ytimg.com': () => new Response(new Uint8Array([1,2,3]), {headers:{'content-type':'image/jpeg'}}),
  })
  const video = {id:'abcdefghijk',description:'',tracks:[{languageCode:'en',baseUrl:'https://www.youtube.com/timedtext?v=abcdefghijk'}]}
  const opts = {fetch,apiKey:''}
  const textOnly = await readYouTube(video,opts)
  assert.deepEqual(textOnly.material,[{source:'字幕节选',text:'One example.'}])
  assert.equal(fetch.calls.length,1)
  const image = {attachmentId:'image-1',mediaType:'image/jpeg',width:10,height:10,bytes:3}
  const previewStore = {imageLimits:{maxImageBytes:1000,maxMessageImageBytes:1000},saveImage:async () => image}
  const visual = await readYouTube(video,{...opts,previewStore})
  assert.deepEqual(visual.material[1].attachment,image)
  assert.equal(fetch.calls.length,3)
})
