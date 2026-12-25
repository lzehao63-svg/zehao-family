# 择好 · AI 分身

[打开手机演示](https://lzehao63-svg.github.io/zehao-family/)

演示版使用页面内的预设回复。聊天内容不会由网页发送给模型或存入浏览器历史。刷新即清空。复制草稿会写入系统剪贴板，请自行在微信发送。请勿在公开页输入隐私信息。

页面提供大字模式、设备朗读和语音输入。离线中文语音是否可用取决于设备。没有离线识别时可自行使用系统键盘听写。

插画是虚构形象。AI 无法代为联系本人或确认现实中的安排。重要的事请直接联系本人。

界面图标来自 [Lucide](https://github.com/lucide-icons/lucide)，见[许可](docs/media/LUCIDE-LICENSE.txt)。人物表达的研究方法参考 [Nuwa Skill](https://github.com/alchaincyf/nuwa-skill)。仓库不包含个人聊天语料和研究档案。

## 在本机预览

使用 Node.js 22 或更新版本。无第三方运行依赖。执行 `node server.mjs`，访问 http://127.0.0.1:8787/ 。未配置任何密钥时只提供演示。执行 `node --test tests/*.mjs` 跑离线测试。

## 独立家用服务

GitHub Pages 只发布 main 分支的 /docs。请给家用版使用独立 HTTPS 域名。公开演示不请求后端，也没有解锁入口。

1. 在独立主机上把 server.mjs 和 docs 放在同一目录，使用普通系统用户、单进程运行。不要用静态服务器发布其他目录。
2. 通过托管平台的服务端秘密配置或受保护的进程管理器注入 DEEPSEEK_API_KEY、FAMILY_PASSCODE。口令请用独立的随机长密码，支持 12 至 128 个字符。两者同时存在才启用。不要在前端、构建参数、链接、GitHub 或日志里放任何真实凭证。
3. 将 SITE_ORIGIN 设为实际家庭网址的 HTTPS 来源，如 `https://family.example.org`，不带路径。PORT 默认 8787。Node 只监听回环地址。用同机 TLS 反向代理转到该端口，保留 Host、Origin 及 Cookie，不记录请求正文、Cookie 等敏感信息。使用 Caddy 时可改用自己的已解析域名并加载以下站点配置。

```caddy
family.example.org {
  reverse_proxy 127.0.0.1:8787
}
```

4. 启动命令为 `node server.mjs`。另一台设备打开 HTTPS 家庭网址，确认提示家人口令。先用错误口令验证拒绝，再用正确口令试聊并退出，确认刷新后仍需验证。请将家庭网址与家人口令分开告知家人。
5. 未提供 STYLE_FILE 时使用默认通用提示。可选的外置 JSON 只支持 chat、help、emotion、close 选择固定语气 plain、follow、verify、listen、short。只用这些枚举值，勿传人物资料。公网服务不需要研究文件。

服务端在计算调用前检查[账户余额](https://api-docs.deepseek.com/zh-cn/api/get-user-balance/)，使用 [DeepSeek 思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/) 和 deepseek-flash。仅转发新输入和有限类别的上轮话题，附简短固定提示，不回传历史、思考过程或完整档案。模型可能出错，关键词筛查无法识别全部敏感信息。输入内容由 DeepSeek 按其服务条款处理。

家用会话最长 12 小时。限制并发 2、每分钟 15 条聊天请求。DAILY_LIMIT 可选 1 至 500，默认 80，按北京时间自然日计。计数和授权只保存在单进程内，重启即清空，无法作为账单硬上限。上线前核对[单价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)和余额，按需在供应商侧另设限额。没有自动续费或充值功能。
