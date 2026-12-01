import test from 'node:test'
import assert from 'node:assert/strict'
import { discover, WINDOWS } from '../lib/selection.js'
import { compare } from '../lib/scorecard.js'

const now = Date.UTC(2026, 6, 1)
function video(id, topic, days = 1, extra = {}) {
  return { id, title: topic, description: '', tags: [], published: new Date(now - days * 86400000).toISOString(),
    duration: '3:00', views: 500, danmaku: 3, ...extra }
}
const discoverWith = (interests, search, overrides) => discover({
  interests, search, verify: async v => v, read: async () => ({ material: [], missing: [] }),
  now, random: () => 0.5, ...overrides,
})
test('新鲜度逐档放宽，重复候选只核验一次；兴趣轮流分配，播放量不加分', async () => {
  const seen = [], read = []
  const a = video('new', 'RAG'), b = video('old', 'RAG', 5, { views: 10000000 }), c = video('second', 'MCP', 4)
  const result = await discoverWith(['RAG','MCP'], async (term, {days}) => ({
    videos: term === 'RAG' ? (days > 3 ? [b, a] : [a]) : (days > 3 ? [c] : []),
  }), { verify: async v => { seen.push(v.id); return v }, read: async v => { read.push(v.id); return { material: [], missing: [] } } })
  assert.deepEqual(result.windows, [3,7])
  assert.deepEqual(read, ['new','second','old'])
  assert.deepEqual(seen.sort(), ['new','old','second'])
})
test('播放量门槛包含 300 次，多兴趣与弹幕均不能豁免；限制时长、多 P 和探索名额', async () => {
  const items = [video('bad','RAG MCP',1,{views:299,danmaku:100}), video('good','RAG MCP',1,{views:300,danmaku:0}),
    video('long','MCP',1,{duration:'2:00:01'}), video('multi1','MCP',1,{parts:4}), video('multi2','MCP',1,{parts:5}),
    video('other','unrelated',1,{description:'no keyword'}), video('another','else')]
  const b = await discoverWith(['RAG','MCP'], async () => ({videos:items}))
  const ids = b.videos.map(v => v.id)
  assert.ok(ids.includes('good'))
  assert.equal(ids.filter(id => id.startsWith('multi')).length, 1)
  assert.equal(ids.filter(id => ['other','another'].includes(id)).length, 1)
  assert.ok(!ids.includes('bad') && !ids.includes('long'))
})
test('标题、简介或标签能证明兴趣；空数据、未知日期和三年前视频不会强行入围', async () => {
  const result = await discoverWith(['ML'], async () => ({videos:[
    video('old','ML',1096),video('unknown','ML',0,{published:''}),video('tagged','Guide',3,{tags:['ML']}),
  ]}))
  assert.deepEqual(result.windows, WINDOWS)
  assert.deepEqual(result.videos.map(v => v.id), ['tagged'])
  assert.deepEqual(result.videos[0].evidence[0].fields,['tags'])
})
test('播放量达标时允许无弹幕；多个兴趣之一请求失败时记录原因并继续', async () => {
  const b = await discoverWith(['RAG','MCP'], async term => {
    if (term === 'RAG') throw Error('quota')
    return {videos:[video('v','MCP',1,{views:300,danmaku:null})]}
  })
  assert.equal(b.videos.length, 1)
  assert.match(b.warnings.join(' '), /RAG.*quota/)
  await assert.rejects(discoverWith(['x'], async () => { throw Error('network') }), /network/)
})
test('无弹幕的低播放视频和播放量未知的探索项均不读取材料', async () => {
  const items = [video('few', 'RAG MCP', 1, { views: 47, danmaku: undefined }),
    video('unknown', 'Other', 1, { views: null }), video('zero', 'Other', 1, { views: 0 })]
  const result = await discoverWith(['RAG', 'MCP'], async () => ({ videos: items }), {
    read: () => assert.fail('未达门槛的视频不应读取材料'),
  })
  assert.deepEqual(result.windows, WINDOWS)
  assert.deepEqual(result.videos, [])
})
test('候选数量、评分维度、材料编号和跨批链接由代码核验', () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk'
  const batches = [{ videos: [{url,views:300,material:[{source:'字幕节选', text:'材料'}]}] }]
  const a = {url, reason:'依据', scores:[3,3,3,2,2], materialIndex:1}
  assert.equal(compare(batches,[a]).winner.total,13)
  assert.equal(compare(batches,[{...a,scores:[3,3,2,2,2]}]).winner,null)
  assert.equal(compare(batches,[{url,reason:'材料不足'}]).winner,null)
  assert.equal(compare([{videos:[]}],[]).winner,null)
  for (const values of [[], [{...a,materialIndex:2}], [{...a,scores:[5,0,0,0,0]}], [{...a,scores:[1,2,3,4]}],
    [{...a,scores:[3.1,3,3,2,2]}], [{...a,url:url.replace('abc','XYZ')}], [a,a]]) assert.throws(() => compare(batches,values))
})
test('旧批次中低播放或未知播放的视频即使拿到满分也不能赢', () => {
  const ids = ['low________', 'unknown____', 'eligible___']
  const videos = [42, null, 300].map((views, i) => ({
    url: 'https://www.youtube.com/watch?v=' + ids[i], views, material: [{source:'字幕节选', text:'示例'}],
  }))
  const assessments = videos.map((v, i) => ({url:v.url, reason:'字幕给出了示例', materialIndex:1,
    scores: i === 2 ? [3,3,3,2,2] : [4,4,4,4,4]}))
  const { rows, winner } = compare([{videos}], assessments)
  assert.equal(winner.video.url, videos[2].url)
  assert.deepEqual(rows.map(r => r.total), [13, null, null])
})

test('明确排除的作者、主题和已看链接不会占用入围名额', async () => {
  const excludedUrls = ['https://youtu.be/example']
  const result = await discoverWith(['RAG'], async () => ({videos:[
    video('excluded-author','RAG',1,{author:'Channel X'}), video('excluded-topic','RAG ad'),
    video('seen','RAG',1,{url:excludedUrls[0]}), video('keep','RAG'),
  ]}), { excludes:['Channel X','ad'], seenUrls:excludedUrls })
  assert.deepEqual(result.videos.map(v => v.id), ['keep'])
  assert.equal(result.checked, 1)
})
