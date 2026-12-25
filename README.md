# 择好 · 我们一家

[公开试聊](https://lzehao63-svg.github.io/zehao-family/) 只发布 docs 目录，使用预设回复，无法进入家庭群。示例消息为虚构，头像与饺子图均由 AI 生成。演示网页不提交消息，刷新后清空。

爸爸、妈妈和本人打开同一个家庭网址，各自填自己的手机号。爸妈共享群消息、图片和家庭记忆。登录页和聊天设置会说明“儿子”的消息由 AI 回复。本人登录后能看消息和照片、听群语音，不能发言、录音、通话、删图或管理记忆。AI 以第一人称聊天，网页通话只连到分身。转账和现实安排请直接与本人确认。

## 登录和长期记忆

- 服务端只接受预先登记的三个不同号码，按号码确定身份。没有公开注册，也没有短信或其他持号验证。**知道网址和手机号的人可在该号码未登录时冒用身份**，只把网址分别私发给家人。浏览器通过 HTTPS 提交号码，数据库只保存带服务端密钥的 HMAC 校验值和会话摘要。
- 每个号码同时限一个浏览器登录。凭据保存在 HttpOnly、SameSite=Strict Cookie 中，最长 30 天。HTTPS 站点额外设置 Secure。先从原浏览器退出再换设备。微信内置浏览器和系统浏览器可能使用不同的登录状态。如果丢失设备或清空了浏览器数据，管理员可以单独撤销该成员的登录。
- 爸妈能翻看同一份聊天。发以“记住”开头的消息，或到设置里的“家庭记忆”添加。全家共用 200 条，每条至多 120 字，添加人可以修改或忘掉。忘掉会移出主动召回，历史气泡仍然存在。
- 群聊需要模型接话时，DeepSeek 会收到当前文字或转写、发言者称呼、最近两小时最多五条消息（含分身回复）的说话人和预设话题标签和至多三条相关记忆。语音交流还会用到近期通话话题。关闭动态音色时可能附上候选短句文字。识别身份、查询记忆以及部分提醒在服务端本地处理。简短追问优先在服务端查找刚说过的物品位置和饮食偏好。历史原文不作为上下文重发，话题没识别出来时仍可能答偏。不要填写隐私、地址或敏感凭证。托管者可以读取家庭数据库，未提供端到端加密。
- 模型为 deepseek-flash，开启高强度思考。每次调用前核对余额。默认每天最多 80 次模型回复请求，额度跨重启保存，按北京时间重置。重复请求按用户和随机消息编号去重。网络错误可能已产生费用。调用价格见 [DeepSeek 官方说明](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。

## 图片、语音和口吻

- 家庭头像只在登录后加载，可以点开查看。Mac 版设置 `FAMILY_AVATARS` 指向仓库外的私有目录，文件名依次为 `ai.jpg`、`mom.jpg`、`dad.jpg`。使用已移除元数据的头像缩略图，每张不超过 128 KiB。
- 云端默认关闭家庭头像。管理员可在本机用 `portraits.mjs` 的 `sealPortrait(secret, person, jpeg)` 按身份加密缩略图，将身份和密文写入 D1 的 `family_portraits` 表。三条记录齐全后再开启 `FAMILY_PORTRAITS=1`。更换服务端密钥需要重新加密头像。不要把个人照片放进静态资源或代码仓库。

- 从下方相册、加号或粘贴选择图片，先预览再确认。浏览器转成最长边 1600 像素以内的 JPEG，服务端丢弃照片附带的定位等元数据。单张最多 500 KiB，累计 100 MiB。只有登录家庭群的成员能查看，图片本身不发给模型。点大图后发送者能删除，记录显示“图片已删除”。备份、已下载或已截屏的副本不受影响。部分设备需要先把 HEIC 转为普通照片。
- 平时用文字聊天，群语音点开才会播放。Mac 版可另配本机 SenseVoice 听写和 Qwen3-TTS 合成，只在点击指定的分身语音时生成声音。管理员可在本地维护本人的问答示例。仓库不含私有问答、录音、声音模板或语音库。

### 私有云端语音

已有私有家庭群配有专属合成短句，Mac 关机后也能用。公开演示没有语音服务。自行部署时默认关闭云端语音，需按下文单独配置。

- 爸妈点左下角语音键，按住说话，松开发送，上滑取消。每条最长 25 秒。三人都能播放群语音，有转写时可点“看文字”。加号里的“语音输入”只生成可编辑的草稿，确认后发送文字。
- 爸妈点加号里的“语音通话”可和分身自动轮流说话。可以在思考或播报时插话。麦克风会在本机识别人声并比对播放回声，检测到新发言就停止上一轮。嘈杂或回声较响时可能误触。常用短句直接播放，其他回答可用下方动态音色或字幕。通话不会同步给群里其他人，挂断或切到后台会关麦。
- 群语音及转写存入 D1，家人发送的音频累计上限为 180 MiB。应用不保存通话录音或逐字稿。通话仅短期使用去重标识、话题及短句编号，5 分钟失效。需要长期记住的内容请发到群里。
- 全家语音消息、听写和通话共用每天 6,000 秒输入上限，优先用 Cloudflare Workers AI 转写。若开启备用转写，主服务故障时会把该段音频送给 DeepSeek，每天最多 600 秒，单独计费。语音限额按 UTC 日期重置。上限是应用设置，实际额度以云账户为准。生成回复仍按模型用量计费。

## 自托管

Node.js 24，内置 SQLite，无需安装应用依赖。先执行 `node --test tests/app.test.mjs`。公开演示用 `node build-demo.mjs` 生成到 docs，仅读取内存示例，禁用网络 API。使用受保护的进程管理器注入以下变量。别把实际值提交到 Git、页面、构建产物、日志或命令行。

| 变量 | 含义 |
|---|---|
| DEEPSEEK_API_KEY | 独立模型密钥 |
| FAMILY_SECRET | 随机生成的独立服务端秘密，至少 32 字符，请保存在密码管理器 |
| FAMILY_DB | 持久化数据库的绝对路径，独立于仓库，仅服务账户可访问 |
| SITE_ORIGIN | 实际家用 HTTPS 网址，不带路径。本机测试可用 http://127.0.0.1:8787 |
| PORT、DAILY_LIMIT | 默认为 8787 和 80 |

用 `node server.mjs` 启动。首次启动建表，服务只监听 127.0.0.1。外部使用时在同机配置 HTTPS 反向代理，保留 Host 和 Origin，并禁记请求正文和凭证。用相同配置在服务端可信终端运行 `node server.mjs register`，按爸爸、妈妈、本人只读的顺序登记三个号码。需要强制退出某个浏览器时，执行 `node server.mjs release dad`，可将 dad 替换为 mom 或 viewer。使用 SQLite 在线备份或在停机后备份整个数据目录，保护备份权限，定期验证恢复能力。

## Cloudflare Workers 与 D1

仓库含独立的云端入口，和 Mac 版使用同一套身份、记忆和群聊逻辑，数据彼此独立。以下步骤供新建服务使用，需要自己的 Workers、D1 权限。升级已有服务时先备份 D1，重新执行 schema.sql 补齐表和触发器，保留原绑定和登录配置。部署会把家用服务、后续收到的群内容交给托管方处理，先确认可以接受。不要上传本机数据库、照片或旧聊天。

1. 使用 Node.js 24 和 Wrangler 4，运行 `wrangler login` 并完成自己的账户授权。用 `wrangler d1 create zehao-family-room` 创建空库。
2. 复制 cloud/wrangler.example.json 为 cloud/wrangler.json，填入新库 ID 和实际 SITE_ORIGIN。保持独立 HTTPS 域名、DB 绑定和 run_worker_first。执行 `node cloud/build.mjs`，构建仅含前端和插画的目录。
3. 执行 `wrangler d1 execute DB --config cloud/wrangler.json --remote --file schema.sql` 建表。执行 `wrangler deploy --config cloud/wrangler.json` 发布应用。核对输出网址与配置一致。未配齐服务端秘密时业务接口拒绝服务。
4. 通过 Workers 控制台的加密 Secret 配置独立的 DEEPSEEK_API_KEY 和 FAMILY_SECRET。后者为 32 至 128 位随机字母、数字、下划线或连字符，和 Mac 的本机配置分离。无须把旧凭证发给任何人。
5. 在终端运行 `bash cloud/register.sh`，先输入与当前 Worker 一致的 FAMILY_SECRET，再按提示输入三个号码。工具在本机生成 HMAC 并登记到 D1。升级前先备份数据库。旧版已登录的浏览器保留原有登录，旧版数字码失效。以后重新登记时，更换号码会让对应成员退出。
6. 只把家庭网址私发给家人，三个人各自输入自己的手机号。本人只读。换浏览器前先退出。无法使用旧设备时，可在 D1 控制台执行 `UPDATE members SET session=NULL,expires=NULL WHERE who='dad'` 撤销爸爸的登录，将 dad 换成 mom 可撤销妈妈的登录。只读成员用 `UPDATE family_viewer SET session=NULL,expires=NULL WHERE slot=1`。操作只影响所选成员的登录状态。
7. 分别验证爸妈互见消息、图片、记忆召回、退出和本人只读权限。免费额度和大陆网络可达性须按实际情况核对。D1 有限期恢复机制不能代替独立备份，模型另计费。

### 自建语音配置

示例配置中 `FAMILY_AUDIO` 和 `ASR_BACKUP` 默认为 `"0"`。启用语音前，确认 Workers AI 的 `AI` 绑定可用，并在私有 D1 的 `speech_bank` 中预置本人授权的合成短句和提示音。字段见 `schema.sql`，`wav` 存 WAV 文件的纯 Base64。需连播两句时，使用相同采样率的单声道 16 位 PCM WAV。仅导入合成结果，原始录音和声音模板留在本机。仓库没有可直接使用的音色，空库只能显示文字回复。

将 `FAMILY_AUDIO` 设为 `"1"`，重新构建并发布。只有接受备用转写的数据处理和费用时，才将 `ASR_BACKUP` 设为 `"1"`。用两个家长账号确认语音互听、通话收发和挂断，再验证只读账号可听群语音、无法拨打或录音。

### 可选的手机端音色转换

- 新部署默认 `FAMILY_TONE="0"`。获授权的家庭使用者可在私有语音库以 v008、v010、v030 三个编号放入本人已合成的参考短句，格式为标准 44 字节头的 24 kHz 单声道 16 位 PCM WAV。仅限已授权的个人音色。原始声样、声音模板和历史聊天不进入仓库或数据库。
- 执行 `python3 cloud/prepare-tone.py` 获取公开的 [OpenVoice V2](https://github.com/myshell-ai/OpenVoice) [INT8 权重](https://huggingface.co/moonbox-dev/OpenVoiceV2-ONNX) 和 [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/)，均为 MIT，版本、散列和版权声明随脚本固定。再执行 `node cloud/build.mjs`。这些公开依赖随私有 Worker 站点发布，GitHub Pages 演示不引用它们。首次语音使用约下载 48 MB，可缓存。只有通用计算组件允许缓存，参考音频、群消息和语音走登录保护。
- 确认已执行新版建表脚本并设置服务端密钥。接受下列费用和处理方式后，将 `FAMILY_TONE` 与 `FAMILY_AUDIO` 同时设为 `"1"` 并发布。要关闭新合成可将 `FAMILY_TONE` 改回 `"0"`，原群记录保留，动态语音改用文字。
- 针对符合条件的短回复，服务端把分身文字交给 [DeepSeek TTS](https://api-docs.deepseek.com/zh-cn/guides/tts/)，每天最多 1,000 个计费字符，按 UTC 日期重置。家长发语音或明确要求时可以回语音，普通消息默认文字。只接受服务端答案，没有自由合成接口。常用问候先按完整回复查找私有语音库，命中后直接播放。群语音使用私有 D1 缓存底音，累计限 64 MiB。通话底音随该次响应返回，不写入群或数据库。手机在内存中完成音色转换，页面关闭后释放。长回复、处理超时或设备不支持时以字幕为准，不直接播放底音。
- 实现参考 [voiceloop](https://github.com/todoforai/voiceloop) 的逐轮取消思路。音频处理在设备端完成。只有通话中识别到的发言交给服务端转写。真实设备的麦克风、外放回声和移动网络状况会影响效果。

若需要先用家庭群再启用 AI，可显式设置 `ALLOW_CHAT_ONLY="1"`。此时仍必须配置 FAMILY_SECRET，页面会标出 AI 尚未启用，家人可聊天、发图和查看消息。配置独立的模型密钥后自动恢复分身回复。

详见 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/) 和 [D1 限制](https://developers.cloudflare.com/d1/platform/limits/)。家庭数据库和设备授权不会自动从 Mac 同步到云端。

按钮和弹层样式改编自腾讯 [WeUI](https://github.com/Tencent/weui)，许可在样式文件中。图标来自 [Lucide](https://github.com/lucide-icons/lucide)，见[许可](docs/media/LUCIDE-LICENSE.txt)。表达研究参考 [Nuwa Skill](https://github.com/alchaincyf/nuwa-skill) 和 [yourself-skill](https://github.com/notdog1998/yourself-skill)。仓库不含私人研究档案与原始语料。
