# 视频侦察 Video Scout

一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）插件，演示**管理 Agent + 多个分工不同的子 Agent** 怎么协作：

输入一个主题，管理 Agent 并行委派 B 站和 YouTube 子 Agent。两个子 Agent 各自筛选并读取至多 3 条视频，管理 Agent 用同一张五项评分卡比较，生成带依据的 Markdown 报告。总分第一且达到 13/20 才推荐，可以没有推荐。中文或中英混合主题会在第一次 YouTube 请求前译为英文。

```mermaid
flowchart TD
    U([你：输入关键词]) --> M
    subgraph DSH[DeepSeek Harness]
        M["<b>管理 Agent</b>　video-scout<br/>工具：bilibili_agent · youtube_agent · save_video_report · present"]
        B["<b>B 站检索 Agent</b>　video-scout-bilibili<br/>工具：bilibili_search"]
        Y["<b>YouTube 检索 Agent</b>　video-scout-youtube<br/>工具：youtube_search"]
        M -- "① 并行分派" --> B
        M -- "① 并行分派" --> Y
        B -. "② 汇报入围视频与材料" .-> M
        Y -. "② 汇报入围视频与材料" .-> M
    end
    B --> BS[(B 站)]
    Y --> YS[(YouTube)]
    M -- "③ 比较评分并写报告" --> D([带链接的推荐文档])
```

旧版界面示例（DeepSeek-V4.1-Flash，真实的 B 站和 YouTube 数据）——标题栏里能看到管理 Agent 派出的 2 个子智能体，下方是它的结论和交付的文档：

![管理 Agent 派出两个子智能体，汇总后给出推荐并交付文档](docs/screenshot-result.png)

## 安装

需要先有 DSH（要求 Node ≥ 24.9）和一个能用的模型：在 DSH 的设置里登录 DeepSeek 账号或填 API Key，或者启动前导出 `DEEPSEEK_API_KEY`。

```bash
npm i -g @deepseek-ai/dsh
```

装插件只要一行：

```bash
dsh plugin --profile web add github:Tingfu-Zhou/Agent-Management-Multi-Agent-Collaboration
```

然后启动：

```bash
dsh web
```

插件是纯 JavaScript、零依赖，安装时不需要构建，也不需要给任何脚本授权。卸载：`dsh plugin --profile web remove dsh-video-scout`。

> 用桌面版 DSH 的话，把 `--profile web` 换成 `--profile desktop`。桌面版没有实测，下面的验证都是在 `web` 上做的。

## 使用

0. 为dsh配置代理（海外用户可跳过此步骤）。
1. 新建会话，选一个工作区文件夹（推荐文档会保存在里面）。
2. 在输入框上方的模式菜单里选 **视频侦察 Video Scout**。
3. 输入关键词，比如 `机器学习入门`，发送。

在 %USERPROFILE%\.dsh\.env 里加一行：

```bash
HTTPS_PROXY=http://127.0.0.1:7897
```
这里的127.0.0.1:7897是我自己的VPN代理，使用时按实际情况替换即可。

<img src="docs/screenshot-presets.png" alt="模式菜单里的三个预设" width="520">

接下来你会看到管理 Agent 派出 2 个子智能体，两份汇报回来之后给出结论，并在对话里附上文档。菜单里的 **B 站检索 Agent** 和 **YouTube 检索 Agent** 就是那两个子 Agent，也可以单独拿来用。

文档保存在 `<工作区>/video-scout/<关键词>-<时间>.md`，列出实际中英文检索词、分项得分、入围依据、引用材料及缺失项。[旧版报告示例](docs/sample-report.md) 保留作界面展示。

### 如何筛选和比较

1. **先找近期候选。** B 站保留用户的主题，YouTube 子 Agent 先翻译，再调用搜索接口。例如输入「面向初学者的 LangGraph 教程」，YouTube 可检索 `LangGraph tutorial for beginners`。先查最近 3 天，合格候选不足时再查 3–7 天、7–30 天等更早的区间，最远回溯 1095 天。
2. **先核验播放量，再筛选兴趣。** B 站和 YouTube 均要求至少 **300 次播放**。播放量未知或不足 300 的视频无法入围，包括探索项和命中多个兴趣的候选。达标后，按标题、简介和标签核对兴趣，同一时间档内参考标题命中和 B 站弹幕密度。多项兴趣轮流取样，每项最多两条，每个平台至多一条探索项。过滤用户明确排除的作者、主题和已看链接。时长上限为两小时（B 站按首 P 计算），超过 3 P 的合集最多一条。
3. **读取入围材料。** B 站读取详情、首 P 可用字幕、弹幕和热门评论；YouTube 读取详情、可用字幕，有 Data API Key 时也尝试读取公开评论。宿主模型支持图像输入时，B 站尝试附进度条预览图或封面，YouTube 尝试附视频预览缩略图。报告区分读取到的材料和缺失项。每个平台最多核验 40 个身份、深读 3 条。
4. **决定是否推荐。** 候选对照表列出播放量，方便核对门槛。管理 Agent 按信息密度、偏好交集、新颖度、情绪价值和表达质量各评 0–4 分，逐条给理由并引用实际读取的材料。播放量不计入得分。证据不足或违反用户要求的候选列为未评分。工具计算总分，同分按管理 Agent 给出的比较顺序，只推荐达到 13/20 的第一名。

选题与评分参考 [dsh-bili-whale 的选题器](https://github.com/Alterssss/dsh-bili-whale/blob/10af44cd4b8249de064e4b662aa2b8e73fb0c58e/tools/commands/feed.mjs)、[五项评分卡](https://github.com/Alterssss/dsh-bili-whale/blob/10af44cd4b8249de064e4b662aa2b8e73fb0c58e/tools/local/report/debrief-default.mjs) 和[分享门槛](https://github.com/Alterssss/dsh-bili-whale/blob/10af44cd4b8249de064e4b662aa2b8e73fb0c58e/tools/lib/share-policy.mjs)。本项目按主题主动检索，偏好和已看信息来自用户本轮提供的内容。原项目依赖账号的长期点赞、收藏反馈和浏览日记没有接入；缺少观看历史时，新颖度只参考本轮材料。

### 可选配置

都不配也能用。需要的话，在启动 DSH 前导出环境变量：

| 环境变量 | 作用 |
| --- | --- |
| `HTTPS_PROXY` | 访问 YouTube 需要代理时设置。DSH 会让所有请求走它 |
| `BILIBILI_COOKIE` | 浏览器登录 B 站后复制的 Cookie。匿名检索被风控（报 412）时再配 |
| `YOUTUBE_API_KEY` | YouTube Data API v3 的 Key。配了就走官方接口，不配走免 Key 检索 |

#### 在 Windows 上配置 YouTube Data API v3

如果 YouTube 子 Agent 能搜到视频，却提示“播放页未返回该视频的详情”，可以启用官方接口来核验发布日期、时长和简介。

1. 在 Google Cloud 项目中启用 **YouTube Data API v3**，然后为该项目创建 API Key。[Google 官方指南](https://developers.google.com/youtube/v3/getting-started?hl=zh-cn)
2. 打开 `%USERPROFILE%\.dsh\.env`，加入下面这行，并将等号右侧的占位符替换为自己的 Key。

   ```dotenv
   YOUTUBE_API_KEY=你的Google_API_Key
   ```

3. 保存文件并完全重启 DSH。如果用的是网页版，在启动 DSH 的终端按 `Ctrl+C`，再运行 `dsh web`。新建会话，单独选择 **YouTube 检索 Agent**，试着发送“请找最近一周的 AI 新闻视频，列出核验过的标题、发布日期和链接”。

## 它是怎么工作的

整个插件分三层，每层都很薄。

**第一层：三个 Agent 是谁、谁管谁 —— 全在 [`cordis.patch.yml`](cordis.patch.yml) 里声明。**
DSH 里一个「预设」就是一个 Agent 的配方：人设 + 它能用的工具。这个文件声明了三个预设：

| 预设 | 人设 | 能用的工具 |
| --- | --- | --- |
| `video-scout` | 管理 Agent：分派、等汇报、做决策、出文档 | `bilibili_agent`、`youtube_agent`（委派）、`save_video_report`、`present` |
| `video-scout-bilibili` | 只负责 B 站的检索员 | `bilibili_search` |
| `video-scout-youtube` | 只负责 YouTube 的检索员 | `youtube_search` |

「管理」关系靠 DSH 自带的委派工具实现：管理 Agent 的预设里挂了两个 `@deepseek-ai/dsh-tool-subagent`，一个绑定 B 站预设，一个绑定 YouTube 预设。管理 Agent 调用 `bilibili_agent` 时，DSH 按绑定的预设新建一个子 Agent——独立的上下文、独立的人设、只有自己那一个检索工具。子 Agent 干完，DSH 把它的最终答复作为通知送回管理 Agent。

工具是隔离的：管理 Agent 没有检索工具，想自己搜也搜不了；检索 Agent 没有委派和写文档的工具，只能检索和汇报。

**第二层：三个工具 —— [`lib/`](lib) 里的三个插件入口。**

- `bilibili_search`（[`lib/sources/bilibili.js`](lib/sources/bilibili.js)）：不需要登录。先取匿名设备标识，再取 WBI 签名密钥，带签名调搜索接口。
- `youtube_search`（[`lib/sources/youtube.js`](lib/sources/youtube.js)）：默认走网页端自己用的 InnerTube 接口，不需要 Key；失败时退回解析搜索结果页；配了 Key 则走官方 Data API。
- `save_video_report`（[`lib/report.js`](lib/report.js)）：把管理 Agent 的决定写成 Markdown。

**第三层：DSH 自带的能力。** 子 Agent 的创建与调度、完成通知、`present`（把文件作为交付物展示给用户），都直接用 DSH 的，没有重新造。

每次检索返回一个会话内的批次号。两个子 Agent 将批次号、入围链接和材料编号报给管理 Agent。保存工具会核对本批全部候选的评分及引用，计算达标首选，再由 `present` 交付。某一平台失败时，报告按另一个平台的实际结果生成；两个平台均失败时，直接报告错误。

## 验证

| 命令 | 覆盖 |
| --- | --- |
| `npm test` | 离线验证平台解析、时间窗扩展、候选筛选、英文请求、材料与评分核验、低于门槛时零推荐 |
| `npm run e2e` | 在真实 DSH Web 中安装插件、分派、发出检索请求、保存并交付报告。默认使用本地模型与站点夹具 |
| `E2E_REAL_SITES=1 npm run e2e` | 请求真实站点；可另外指定 `E2E_REAL_MODEL=1` 和 `DEEPSEEK_API_KEY` 验证真实模型 |
| `node bin/video-scout.mjs both 机器学习 --youtube-query "machine learning"` | 直接检查两站搜索接口。CLI 也可用 `DEEPSEEK_API_KEY` 自动翻译中文，`VIDEO_SCOUT_TRANSLATION_MODEL` 可覆盖翻译模型。DSH 会话直接使用宿主模型翻译 |

端到端测试需要 Node ≥ 24.9、`dsh` 及 [Playwright](https://playwright.dev/) 的 Chromium。`DSH_BIN` 可指定 DSH 路径，`CHROMIUM_BIN` 可指定已有 Chromium。

## 目录

```
cordis.patch.yml        三个 Agent 预设（人设、工具、委派关系）
lib/
  bilibili.js           插件入口：注册 bilibili_search
  youtube.js            插件入口：注册 youtube_search
  report.js             插件入口：注册 save_video_report
  search-tool.js        两个检索工具共用的工具定义
  selection.js          时间窗口、兴趣轮换和入围规则
  scorecard.js          分项核验、排名和报告
  run-store.js          批次与材料登记簿
  report-render.js      链接核对、Markdown 渲染
  sources/              B 站 / YouTube 的检索实现（不依赖 DSH，可单独使用）
bin/video-scout.mjs     命令行：不经过 DSH 直接试检索
test/                   单元测试、夹具、端到端测试
```

## 已知限制

- **B 站风控。** 匿名检索偶尔会被拦（HTTP 412），云服务器的 IP 更容易遇到。稍等再试，或配置 `BILIBILI_COOKIE`。
- **YouTube 需要能访问。** 国内网络要配 `HTTPS_PROXY`。
- **YouTube 的时间窗口。** 官方 API 传入发布时间范围；免 Key 网页端用日期检索词缩小范围，再核验播放页发布日期。
- **检索记录只在内存里。** 任务跑到一半重启 DSH，管理 Agent 再保存文档时对不上记录；需要重新检索对应平台。
- **检索 Agent 还能看到一个 `working_directory` 工具。** 它是 DSH 全局注册的，不属于这个插件；实测中模型没有去用它。
- **只在 DSH 0.2.2-rc.1 的 `web` profile 上测过。** DSH 还在预览阶段，接口可能变；`package.json` 里的 `engines.dsh` 据此限定了版本范围。
- 检索用的是两个站点的网页端接口，不是官方开放 API（YouTube 配了 Key 时除外），站点改版可能导致失效。请只用于个人学习和演示。

## 致谢

实现时参考了 [dsh-bili-whale](https://github.com/Alterssss/dsh-bili-whale) 和 [OpenBiliClaw](https://github.com/whiteguo233/OpenBiliClaw)。WBI 签名算法来自 [bilibili-API-collect](https://github.com/SocialSisterYi/bilibili-API-collect) 的文档。

[MIT](LICENSE)
