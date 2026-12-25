# 择好 · 我们一家

[公开试聊](https://lzehao63-svg.github.io/zehao-family/) 只发布 docs 目录，使用预设回复，无法进入家庭群。示例消息为虚构，头像与饺子图均由 AI 生成。演示网页不提交消息，刷新后清空。

爸爸、妈妈和本人打开同一个家庭网址，各自填自己的手机号。爸妈共享群消息、图片和家庭记忆，能看到“儿子”是 AI 分身、择好本人能查看群消息和照片的提示。本人登录后只能查看，不能发言、录音、删图或管理记忆。择好以第一人称聊天，界面常驻 AI 分身标识。AI 不接电话、不转账、不代替本人确认现实安排。

## 登录和长期记忆

- 服务端只接受预先登记的三个不同号码，按号码确定身份。没有公开注册，也没有短信或其他持号验证。**知道网址和手机号的人可在该号码未登录时冒用身份**，只把网址分别私发给家人。浏览器通过 HTTPS 提交号码，数据库只保存带服务端密钥的 HMAC 校验值和会话摘要。
- 每个号码同时限一个浏览器登录。凭据保存在 HttpOnly、SameSite=Strict Cookie 中，最长 30 天。HTTPS 站点额外设置 Secure。先从原浏览器退出再换设备。微信内置浏览器和系统浏览器可能使用不同的登录状态。如果丢失设备或清空了浏览器数据，管理员可以单独撤销该成员的登录。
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

用 `node server.mjs` 启动。首次启动建表，服务只监听 127.0.0.1。外部使用时在同机配置 HTTPS 反向代理，保留 Host 和 Origin，并禁记请求正文和凭证。用相同配置在服务端可信终端运行 `node server.mjs register`，按爸爸、妈妈、本人只读的顺序登记三个号码。需要强制退出某个浏览器时，执行 `node server.mjs release dad`，可将 dad 替换为 mom 或 viewer。使用 SQLite 在线备份或在停机后备份整个数据目录，保护备份权限，定期验证恢复能力。

## Cloudflare Workers 与 D1

仓库含独立的云端入口，和 Mac 版使用同一套身份、记忆和群聊逻辑，数据彼此独立。下面需要本人拥有 Workers 及 D1 权限。部署会把家用服务、后续收到的群内容交给托管方处理，先确认可以接受。不要上传本机数据库、照片或旧聊天。

1. 使用 Node.js 24 和 Wrangler 4，运行 `wrangler login` 并完成自己的账户授权。用 `wrangler d1 create zehao-family-room` 创建空库。
2. 复制 cloud/wrangler.example.json 为 cloud/wrangler.json，填入新库 ID 和实际 SITE_ORIGIN。保持独立 HTTPS 域名、DB 绑定和 run_worker_first。执行 `node cloud/build.mjs`，构建仅含前端和插画的目录。
3. 执行 `wrangler d1 execute DB --config cloud/wrangler.json --remote --file schema.sql` 建表。执行 `wrangler deploy --config cloud/wrangler.json` 发布应用。核对输出网址与配置一致。未配齐服务端秘密时业务接口拒绝服务。
4. 通过 Workers 控制台的加密 Secret 配置独立的 DEEPSEEK_API_KEY 和 FAMILY_SECRET。后者为 32 至 128 位随机字母、数字、下划线或连字符，和 Mac 的本机配置分离。无须把旧凭证发给任何人。
5. 在终端运行 `bash cloud/register.sh`，先输入与当前 Worker 一致的 FAMILY_SECRET，再按提示输入三个号码。工具在本机生成 HMAC 并登记到 D1。升级前先备份数据库。旧版已登录的浏览器保留原有登录，旧版数字码失效。以后重新登记时，更换号码会让对应成员退出。
6. 只把家庭网址私发给家人，三个人各自输入自己的手机号。本人只读。换浏览器前先退出。无法使用旧设备时，可在 D1 控制台执行 `UPDATE members SET session=NULL,expires=NULL WHERE who='dad'` 撤销爸爸的登录，将 dad 换成 mom 可撤销妈妈的登录。只读成员用 `UPDATE family_viewer SET session=NULL,expires=NULL WHERE slot=1`。操作只影响所选成员的登录状态。
7. 分别验证爸妈互见消息、图片、记忆召回、退出和本人只读权限。免费额度和大陆网络可达性须按实际情况核对。D1 有限期恢复机制不能代替独立备份，模型另计费。

若需要先用家庭群再启用 AI，可显式设置 `ALLOW_CHAT_ONLY="1"`。此时仍必须配置 FAMILY_SECRET，页面会标出 AI 尚未启用，家人可聊天、发图和查看消息。配置独立的模型密钥后自动恢复分身回复。

详见 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) 和 [D1 限制](https://developers.cloudflare.com/d1/platform/limits/)。家庭数据库和设备授权不会自动从 Mac 同步到云端。

按钮和弹层样式改编自腾讯 [WeUI](https://github.com/Tencent/weui)，许可在样式文件中。图标来自 [Lucide](https://github.com/lucide-icons/lucide)，见[许可](docs/media/LUCIDE-LICENSE.txt)。表达研究参考 [Nuwa Skill](https://github.com/alchaincyf/nuwa-skill) 和 [yourself-skill](https://github.com/notdog1998/yourself-skill)。仓库不含私人研究档案与原始语料。
