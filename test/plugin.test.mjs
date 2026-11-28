import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as bilibili from '../lib/bilibili.js'
import * as youtube from '../lib/youtube.js'
import * as report from '../lib/report.js'
import { runKeyOf } from '../lib/run-store.js'
import { startFakeSites } from './e2e/fake-sites.mjs'

function host(config = {}) {
  const tools = new Map()
  const ctx = { tools: { register: tool => tools.set(tool.name, tool) }, get: name => ({
    workingDirectory: { ensure: agent => agent.cwd }, subagents: { rootOf: agent => agent.root ?? agent },
  })[name] }
  for (const p of [bilibili, youtube, report]) p.apply(ctx, config)
  return Object.fromEntries(tools)
}
test('三个 DSH 插件注册平台检索和报告工具，拒绝无效参数与输出目录', async () => {
  const tools = host()
  assert.deepEqual(Object.keys(tools), ['bilibili_search', 'youtube_search', 'save_video_report'])
  for (const t of Object.values(tools)) {
    assert.equal(t.parameters.additionalProperties, false)
    assert.equal(typeof t.output.render, 'function')
    await assert.rejects(t.execute({ keyword: ' ' }), /keyword/)
  }
  for (const dir of ['../outside', '/abs']) assert.throws(() => host({ dir }), /相对路径/)
})
test('根会话判定兼容旧宿主和独立使用', () => {
  const root = { id: 'r' }, mid = { id: 'm', session: { header: { parentSession: 'r' } } }
  const agent = { id: 'leaf', session: { header: { parentSession: 'm' } } }
  assert.equal(runKeyOf({ get: name => name === 'agents' && { get: id => id === 'm' ? mid : root } }, { agent }), 'r')
  assert.equal(runKeyOf({}, { agent }), 'm')
  assert.equal(runKeyOf({}, { agent: root }), 'r')
})
test('中文任务经过两个真实检索工具的 HTTP 调用，记录与报告使用同一批材料', async t => {
  const sites = await startFakeSites()
  t.after(() => sites.close())
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'scout-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const tools = host({ apiBase: sites.url, origin: sites.url })
  const manager = { id: 'manager', cwd }
  const child = id => ({ agent: { id, root: manager } })
  const b = tools.bilibili_search, y = tools.youtube_search
  await assert.rejects(y.execute({ keyword: '机器学习', queries: ['machine 学习'] }, child('y')), /英文/)
  assert.deepEqual(sites.hits, [])
  const keyword = '机器学习'
  const [bs, ys] = await Promise.all([
    b.execute({ keyword }, child('b')),
    y.execute({ keyword, queries: ['machine learning'] }, child('y')),
  ])
  assert.ok(sites.queries.some(q => q.platform === 'bilibili' && q.query === keyword))
  assert.ok(sites.queries.some(q => q.platform === 'youtube' && q.query.startsWith('machine learning after:')))
  assert.ok(bs.videos.length && ys.videos.length)
  assert.ok(bs.videos.length <= 3 && ys.videos.length <= 3)
  assert.match(y.output.render({}, ys)[0].text, /实际检索：machine learning/)
  assert.ok(bs.videos.some(v => v.material.some(m => m.source.includes('弹幕'))))
  const assessments = [ys, bs].flatMap(batch => batch.videos.map(v => ({
    url: v.url, reason: '材料比较说明', ...(v.material.length ? { materialIndex: 1, scores: [4, 3, 2, 2, 2] } : {}),
  })))
  const args = { keyword, batchIds: [bs.batchId, ys.batchId], assessments }
  const save = tools.save_video_report
  await assert.rejects(save.execute(args, { agent: { id: 'other', cwd } }), /找不到/)
  await assert.rejects(save.execute({ ...args, assessments: [] }, { agent: manager }), /逐条/)
  const value = await save.execute(args, { agent: manager })
  assert.equal(path.dirname(value.path), path.join(cwd, 'video-scout'))
  assert.equal(value.picks.length, 1)
  assert.equal(value.listedCount, assessments.length)
  const md = await readFile(value.path, 'utf8')
  assert.ok(md.includes('13/20') && md.includes('视频详情页简介') && md.includes('实际检索词：machine learning'))
  assert.match(save.output.render({}, value)[0].text, /请用 present/)
  for (const a of assessments) if (a.scores) a.scores = [2,2,2,2,2]
  const below = await save.execute(args, { agent: manager })
  assert.equal(below.picks.length, 0)
  assert.match(await readFile(below.path, 'utf8'), /未达到 13 分/)
})
