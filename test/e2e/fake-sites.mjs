/**
 * 端到端测试用的「假视频站」：一个本地 HTTP 服务，同时扮演 B 站 API 和 YouTube 网页端，
 * 用 test/fixtures 里的夹具应答。这样端到端测试不依赖外网，结果也完全可复现。
 */
import http from 'node:http'
import { extractVideos } from '../../lib/sources/youtube.js'
import { readFileSync } from 'node:fs'

const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')

/**
 * @returns {Promise<{url:string, hits:string[], close:() => Promise<void>}>} hits 记录被访问过的路径
 */
export async function startFakeSites() {
  const hits = [], queries = []
  const bili = JSON.parse(fixture('bilibili-search.json')).data.result
  const tube = extractVideos(JSON.parse(fixture('youtube-innertube.json')))
  const today = new Date(Date.now() - 86400000)

  const routes = {
    '/x/frontend/finger/spi': fixture('bilibili-spi.json'),
    '/x/web-interface/nav': fixture('bilibili-nav.json'),
    '/x/web-interface/wbi/search/type': fixture('bilibili-search.json'),
    '/youtubei/v1/search': fixture('youtube-innertube.json'),
  }
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    hits.push(`${request.method} ${url.pathname}`)
    let payload = ''
    for await (const chunk of request) payload += chunk
    let body = routes[url.pathname]
    if (url.pathname.endsWith('/wbi/search/type')) {
      queries.push({ platform: 'bilibili', query: url.searchParams.get('keyword') })
      body = JSON.stringify({ code: 0, data: { result: bili.map(v => ({ ...v, pubdate: today.getTime()/1000 })) } })
    }
    if (url.pathname === '/youtubei/v1/search') queries.push({ platform: 'youtube', query: JSON.parse(payload).query })
    if (url.pathname === '/x/web-interface/view') {
      const v = bili.find(v => v.bvid === url.searchParams.get('bvid'))
      body = JSON.stringify({ code: 0, data: { bvid: v.bvid, title: v.title, desc: v.description, aid: v.aid,
        owner: { name: v.author }, pubdate: Math.floor(today.getTime()/1000), pages: [{ cid: v.aid, duration: 560 }] } })
    }
    if (url.pathname === '/x/player/wbi/v2') body = JSON.stringify({ code: 0, data: {} })
    if (url.pathname === '/x/v2/reply') body = JSON.stringify({ code: 0, data: { replies: [{ content: { message: '章节例子清楚' } }] } })
    if (url.pathname === '/x/v1/dm/list.so') body = '<i><d p="0">课程例子</d></i>'
    if (url.pathname === '/watch') {
      const v = tube.find(v => v.id === url.searchParams.get('v'))
      const player = { videoDetails: { videoId: v.id, title: v.title, author: v.author, shortDescription: v.description,
        lengthSeconds: v.duration === '直播中' ? undefined : '480' }, microformat: { playerMicroformatRenderer: { publishDate: today.toISOString() } } }
      body = '<script>var ytInitialPlayerResponse = ' + JSON.stringify(player) + ';</script>'
    }
    // 搜索接口必须带 WBI 签名，顺便验证插件确实签了名
    if (url.pathname.endsWith('/wbi/search/type') && !/^[0-9a-f]{32}$/.test(url.searchParams.get('w_rid') ?? '')) {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"code":-403,"message":"missing w_rid"}')
      return
    }
    if (body === undefined) return void response.writeHead(404).end('not found')
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    hits, queries,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}
