# 择好 · 我们一家

[公开试聊](https://lzehao63-svg.github.io/zehao-family/) 只发布 docs 目录，使用预设回复，无法进入家庭群。示例消息为虚构，头像与饺子图均由 AI 生成。演示网页不提交消息，刷新后清空。

爸爸和妈妈各自配对，一人一台有效设备，群消息、图片和家庭记忆共享。两位家长都能看到“儿子”是 AI 分身、择好本人能查看群消息和照片的提示。本人有独立的只读入口，可查看家庭群消息和图片，不能发言、录音、删图或管理记忆。择好以第一人称聊天，界面常驻 AI 分身标识。AI 不接电话、不转账、不代替本人确认现实安排。

## 登录和长期记忆

- 配对需要预先登记的手机号和各自独立的 12 位随机码，有效期 24 小时，使用即失效。手机号码配合已知渠道单独交付的配对码用于身份校验。未接入运营商短信验证。不要把两份码发在同一个群，勿将 PIN 写入链接。
- 登录凭据保存在 HttpOnly、SameSite=Strict Cookie 中，最长 30 天。HTTPS 站点额外设置 Secure。换设备需重新配对，退出、撤销或重置均会使旧设备失效。无开放注册。手机号、配对码和会话令牌不以明文写入数据库。
- 爸妈能翻看同一份聊天。明确发“记住，爸爸喜欢韭菜馅饺子”或到设置里的“家庭记忆”添加。全家共用 200 条，每条至多 120 字，添加人有权忘掉。忘掉会移出主动召回，历史气泡仍然存在。
- 服务端只发送当前一条新输入、发言者称呼、最近两小时最多五条消息的固定话题类别和至多三条相关的主动记忆给 DeepSeek。识别身份、查询记忆以及部分提醒在服务端本地处理。历史原文不作为上下文重发，连续追问时可能缺少细节。不要填写隐私、地址或敏感凭证。数据库保存群文本，托管者有权管理数据库，未提供端到端加密。
- 模型为 deepseek-flash，开启高强度思考。每次调用前核对余额。每天最多 80 次模型请求，额度跨重启保存，按北京时间重置。重复请求按用户和随机消息编号去重。网络错误可能已产生费用。调用价格见 [DeepSeek 官方说明](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。

## 图片、语音和口吻

- 从下方相册、加号或粘贴选择图片，先预览再确认。浏览器转成最长边 1600 像素以内的 JPEG，服务端丢弃照片附带的定位等元数据。单张最多 500 KiB，累计 100 MiB。只有登录家庭群的成员能查看，图片本身不发给模型。点大图后发送者能删除，记录显示“图片已删除”。备份、已下载或已截屏的副本不受影响。部分设备需要先把 HEIC 转为普通照片。
- 平时发文字，不自动播放。点文字可以复制或选择系统朗读。家人用语音输入时先转成可改的文字，确认后才会发到群里。
- Mac 家用版可用独立的本机模块开启 SenseVoice 中文转写和 Qwen3-TTS 语音合成。启用本人声音后，发过至少 9 条文字、距上一条语音至少 6 小时，分身才可能在合适的家常话题里主动发一条语音。明确说“发个语音呗”可直接触发。两人看到同一条语音，点“看文字”可以直接读。
- 只记录哪些回复是语音，家人点播放时才在 Mac 上合成。必须已登录且消息是已标记的分身语音，不支持任意文字仿声。语音服务不可用时回落到文字。公开演示和独立云端均不提供本机音色。
- Mac 版可使用独立的本机工具维护本人给出的问答示例。同一说法归一化后匹配，不从父母聊天中自动学习本人语气。仓库不含本机问答、语音引擎、声音文件或个人环境配置。
- 公共界面由 `node build-demo.mjs` 从 family 生成，只接入 docs/demo.mjs 的内存数据，禁用网络 API。测试运行 `node --test tests/app.test.mjs`。升级已有云端服务时先备份 D1 并重新执行 schema.sql，补齐图片表和触发器。Mac 版启动时自动完成建表。

## 自托管

Node.js 24，内置 SQLite，无需安装应用依赖。先执行 `node --test tests/app.test.mjs`。使用受保护的进程管理器注入以下变量。别把实际值提交到 Git、页面、构建产物、日志或命令行。

| 变量 | 含义 |
|---|---|
| DEEPSEEK_API_KEY | 独立模型密钥 |
| FAMILY_SECRET | 随机生成的独立服务端秘密，至少 32 字符，请保存在密码管理器 |
| FAMILY_DB | 持久化数据库的绝对路径，独立于仓库，仅服务账户可访问 |
| SITE_ORIGIN | 实际家用 HTTPS 网址，不带路径。本机测试可用 http://127.0.0.1:8787 |
| PORT、DAILY_LIMIT | 默认为 8787 和 80 |

用 `node server.mjs` 启动。首次启动建表。服务只监听 127.0.0.1。外部使用时在同机配置 HTTPS 反向代理，保留 Host 和 Origin，并禁记请求正文和凭证。用相同的配置在服务端终端运行 `node server.mjs pair`，分别为 dad 和 mom 设置手机号并获取一次性配对码。只在可信终端操作。使用 SQLite 在线备份或在停机后备份整个数据目录，保护备份权限，定期验证恢复能力。

## Cloudflare Workers 与 D1

仓库含独立的云端入口，和 Mac 版使用同一套身份、记忆和群聊逻辑，数据彼此独立。下面需要本人拥有 Workers 及 D1 权限。部署会把家用服务、后续收到的群内容交给托管方处理，先确认可以接受。不要上传本机数据库、照片或旧聊天。

1. 使用 Node.js 24 和 Wrangler 4，运行 `wrangler login` 并完成自己的账户授权。用 `wrangler d1 create zehao-family-room` 创建空库。
2. 复制 cloud/wrangler.example.json 为 cloud/wrangler.json，填入新库 ID 和实际 SITE_ORIGIN。保持独立 HTTPS 域名、DB 绑定和 run_worker_first。执行 `node cloud/build.mjs`，构建仅含前端和插画的目录。
3. 执行 `wrangler d1 execute DB --config cloud/wrangler.json --remote --file schema.sql` 建表。执行 `wrangler deploy --config cloud/wrangler.json` 发布应用。核对输出网址与配置一致。未配齐服务端秘密时业务接口拒绝服务。
4. 通过 Workers 控制台的加密 Secret 配置独立的 DEEPSEEK_API_KEY 和 FAMILY_SECRET。后者为 32 至 128 位随机字母、数字、下划线或连字符，和 Mac 的本机配置分离。无须把旧凭证发给任何人。
5. 在自己终端运行 `bash cloud/pair.sh`，按提示分开配对。手机号码与配对码在本机合成配对校验值，数据库仅收到校验值和有效期等必要字段。首次登录时手机将号码和配对码经 HTTPS 提交给家庭 Worker。重置某人的码会使当前设备退出。
6. 再运行一次配对工具，选择 viewer 生成你自己的独立查看码。用你自己的手机或电脑打开同一站点的 `/?view=son`，输入 12 位查看码。网址本身不授予权限。仅在你自己的浏览器登录，查看码只能用一次，24 小时内有效。
7. 两台手机各自实测登录、互见消息、记忆召回与撤销后再用于日常聊天。免费额度和大陆网络可达性须按实际情况核对。D1 有限期恢复机制不能代替独立备份，模型另计费。

若需要先用家庭群再启用 AI，可显式设置 `ALLOW_CHAT_ONLY="1"`。此时仍必须配置 FAMILY_SECRET，页面会标出 AI 尚未启用，家人可聊天、发图和查看消息。配置独立的模型密钥后自动恢复分身回复。

详见 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) 和 [D1 限制](https://developers.cloudflare.com/d1/platform/limits/)。家庭数据库和设备授权不会自动从 Mac 同步到云端。

按钮和弹层样式改编自腾讯 [WeUI](https://github.com/Tencent/weui)，许可在样式文件中。图标来自 [Lucide](https://github.com/lucide-icons/lucide)，见[许可](docs/media/LUCIDE-LICENSE.txt)。表达研究参考 [Nuwa Skill](https://github.com/alchaincyf/nuwa-skill) 和 [yourself-skill](https://github.com/notdog1998/yourself-skill)。仓库不含私人研究档案与原始语料。
