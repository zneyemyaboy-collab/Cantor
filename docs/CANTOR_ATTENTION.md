# Cantor 置顶关注（Windows 试用版）

从手机 Cantor 的通知中心打开「置顶关注」。原有鸿蒙或安卓客户端可以加载配对电脑提供的手机页面。打开后可查看微信和 QQ 各自的最后采集时间、可读数量、待判断和已归档事项。

下面的预览使用虚构会话，在手机尺寸的浏览器里截图。鸿蒙通知桥由测试程序模拟。

<img src="assets/attention-light.png" width="300" alt="浅色模式下的置顶关注页面"> <img src="assets/attention-dark.png" width="262" alt="深色模式下的置顶关注页面">

## 先做一次验收

1. 让 Windows 微信和 QQ 登录并保持浅色界面，聊天列表滚到顶部。打开手机上的「置顶关注」，开启所需来源。第一次读取只建立基线，列表为空是正常现象。QQ 收进托盘时可以开启「QQ 托盘采集」。电脑空闲 30 秒后可能短暂出现 QQ 窗口。
2. 等待一条置顶文本预览自然变化，或自行用另一台设备发一条无敏感信息的测试内容。点「刷新」查看。首次检查需要辨认文字，请留一点时间。未读标记不保证保留，特别是 QQ 重新显示窗口时。
3. 根据 [OpenAI 的本机接入说明](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot)，在 ChatGPT 桌面应用中打开 Dot 的电脑设置，确认允许访问本机。保持 ChatGPT 在线。给 Codex 的权限和给 Dot 的权限相互独立。
4. 在「如何让 Dot 判断？」里选择「复制单次检查指令」，交给自己的 Dot。等待它调用本地技能，返回页面刷新，检查「最近读取」「最近判断」及处理结果。该时间只证明技能被读写，实际调用者需以 Dot 任务记录核实。持续接收变化还需要下一节的事件订阅。
5. 在 Cantor 通知设置启用手机提醒和系统权限，先试「测试通知」。在关注页对一条待处理项选择「一小时后提醒」，或让 Dot 对已确认的测试消息判断为 notify。检查通知中心、手机系统横幅和重新联网后的去重。应用内标记已处理会阻止新的补发，不能撤回已经显示的系统通知。

## 连接 Dot 事件

电脑端 Cantor 发现预览发生变化后，将一条编号交给已订阅的 Dot。Dot 通过本机技能读取对应预览，判断是否值得打扰机主。判为 notify 后由已配对的手机 Cantor 获取提醒。手机无需直接访问 OpenAI。电脑需要保持在线，手机所在网络需要能访问配对时使用的 Cantor 地址。OpenAI 的隧道只负责电脑与 OpenAI 的连接，不会替手机提供访问电脑的网络。

1. 先完成一次手动检查。在仓库根目录执行 `node --no-warnings pc-server/scripts/attention-mcp.mjs`，保持窗口打开。在另一个终端执行 `node --no-warnings pc-server/scripts/check-attention-mcp.mjs` 确认本机事件接口。默认仅监听回环地址的 43319 端口。主服务 43310 包含其他能力，不能用作事件接口。
2. 按 [OpenAI 的隧道说明](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)在[隧道管理页](https://platform.openai.com/settings/organization/tunnels)创建一条专用于 Cantor 的隧道，关联目标 ChatGPT 工作区。选中浏览器或其他应用的现有隧道不会为 Cantor 创建新连接。下载页面只提供客户端。创建需要 Tunnels Read 和 Manage 权限，运行需要 Read 和 Use。运行密钥由机主在本机设置给官方客户端，使用环境变量引用，不要填在聊天、命令行参数或仓库文件里。
3. 使用[官方 Windows 客户端](https://github.com/openai/tunnel-client/releases/latest)和下列 PowerShell 示例。先将客户端加入当前终端的 PATH。命令中只输入专用隧道 ID。私有地址由程序从本机读取，勿分享配置或输出完整调试日志。

```powershell
$folder = Join-Path $env:APPDATA 'Agent Control\attention'
$endpoint = [IO.File]::ReadAllText((Join-Path $folder 'mcp-address.txt'))
$id = Read-Host 'Cantor tunnel ID'
tunnel-client init --sample sample_mcp_remote_no_auth --profile cantor-attention --tunnel-id $id --mcp-server-url $endpoint --health-listen-addr 127.0.0.1:43320
tunnel-client doctor --profile cantor-attention
tunnel-client run --profile cantor-attention --log.level warn
```

4. 已有同名配置时先核对用途，勿覆盖其他服务。连接后检查 `http://127.0.0.1:43320/readyz`。在 ChatGPT 插件里添加自定义 MCP 服务器，选择 Tunnel 和这条专用隧道。本地服务使用随机路径，未配置 OAuth。只能看到只读的 `cantor_connection` 工具。先核对工具是否可用，再从关注页复制事件指令给自己的 Dot。只有实际收到 `events/subscribe` 并完成回调验证后，关注页才显示已订阅。自定义 MCP 的入口和 [MCP Events 支持](https://developers.openai.com/plugins/build/mcp-events)需分别确认。
5. 等一条新预览进来。先看事件是否被接收，再核对 Dot 运行记录中对应的本地读取和判断，最后在手机断开代理、使用移动网络时试收。收到回调的 2xx 响应只说明成功投递，Dot 可能合并多条事件处理。请分别测试前台、后台、锁屏和断网重连。无法访问电脑时不应凭编号猜测正文。

Windows 上按上述配置运行时，打开或刷新「置顶关注」会从电脑回环端口 43320 获取隧道状态。尚未收到响应时显示「等待首次响应」，上次响应超过两分钟则显示「隧道响应已中断」。也可在电脑上执行 `tunnel-client health --port 43320 --require-control-plane-poll`。手机不接收隧道配置、密钥或原始指标。

隧道收到响应且 Dot 尚未订阅时，支持[本地队列健康检查](https://github.com/openai/tunnel-client/blob/master/docs/health.md)的客户端还会显示本次启动以来是否收到远端请求。此项只使用 `/health/queue` 的累计入队次数是否大于零，客户端重启后重新统计。旧客户端不显示此项。

- **尚未收到请求**时，在 ChatGPT 网页的插件里核对当前隧道，确认已创建并安装 Cantor 插件。请 Dot 调用一次 `cantor_connection`。已有可用插件无需重新创建。
- **已收到请求**时，说明有请求进入此客户端。即使来自其他工具或请求处理失败也会计入。若仍未订阅，请从「如何让 Dot 判断？」复制指令给自己的 Dot，确认它有权访问这台电脑。
- **已订阅**只说明电脑已登记回调。请在 [ChatGPT 的任务列表](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt)确认原任务已启用且没有待确认操作。若处于暂停状态，核实原因后可恢复原任务。再核对新预览的投递、Dot 实际判断和手机提醒。若仍有投递后待判断的记录，展开「如何让 Dot 判断？」可查看数量。只统计本次订阅中仍保留的记录，机主自行处理也会使待判断的数量减少。订阅前的记录可以用单次检查指令处理。

每个安装只接受一个订阅目标。签名密钥与回调地址在本地加密保存，解密材料和私有地址位于同一用户的 attention 目录，请保护整个目录。只向通过域名、公网地址和 TLS 校验的 OpenAI HTTPS 回调发送签名请求。若本机网络软件给域名分配 198.18.0.0/15 虚拟地址，默认停止投递。可选择在事件进程启动前设置 `$env:CANTOR_EVENT_DNS='cloudflare'`，仅在检测到该情形时经 Cloudflare 的加密 DNS 查询 OpenAI 域名，不附带回调路径或消息数据。订阅最多有效 24 小时，需由对端续期。失败会有限次重试，断订期间的新消息不会通过事件补发，可以手动检查收件箱。

要停止事件，在 Dot 端取消订阅，确认本机显示未订阅后关闭隧道客户端和事件接口。单独关掉隧道客户端只会中断后续 MCP 调用，已订阅的事件服务仍可能直接向回调地址投递。要立即停止某个来源的投递，在关注页关闭对应开关。已在传输中的请求无法保证被撤回。

## 能力与限制

- Windows 主机每约 4 秒检查已显示窗口的置顶预览区域，内容不变时跳过文字识别。每约 45 至 48 秒做一次完整检查并更新健康状态。快速检查不拉起托盘窗口。点击刷新也会检查，30 秒内复用最近一轮。只处理通过分区与头像位置校验的布局。暂不支持深色、折叠、滚出可见范围或所有行都是置顶且无普通行边界的列表。
- 微信的选中行或 QQ 的普通会话高亮正好在置顶分界处时，若下一行能确认为普通会话，保留上方可确认的置顶预览。分界处的高亮行只计入候选数，不读取内容，也不据此取消已有跟进。状态会显示为部分可读。微信铺满预览宽度的长句末尾，识别成两个点或三个点的省略号按同一预览处理。
- 只能看到每行最后一条预览。相同内容、连续消息、被截断的正文、图片语音、同名会话、选中行和客户端升级会影响覆盖。不能保证识别到所有置顶，也不能由此推断已读、已回复或是否完成。颜色和几何特征可能误判，请核对预览来源。
- 首次读取、暂停后重新开启、首次见到的新名称仅建立基线。检测到取消置顶时停止更新，未判断和跟进中的事项会归档。暂停只停止该来源的新采集、技能读取和新提醒，历史仍然可见。
- 关注页内的「刷新」只更新采集和本机记录。未连接并订阅事件时，Cantor 不能唤醒 Dot。Dot 必须实际调用本地技能，follow 在到期后的下一次收件箱读取才返回。没有读取时间时不要依赖主动提醒。
- 已配对的手机应用复用 Codex 的实时连接。电脑监听本机收件箱的变动，Dot 判断需要通知或延后提醒到期时，通过 `mobile_notice` 发送类型、编号和时间，不发送联系人、预览或摘要。手机兼容旧版电脑端的 `attention_alert`，两种格式进入同一接收函数。连接建立、恢复网络、回到前台时补查，应用运行时每 10 秒再检查一次。两种方式共用去重记录。浏览器的普通连接不订阅置顶提醒。
- 只在启用手机通知时提示。最近 24 小时最多补收 40 条，同一站点保留最近 100 个已处理提醒编号。提交给原生桥不能证明系统已送达。应用被挂起、被杀、清缓存、切换连接域名或系统拒绝权限时可能延迟、漏发或重复。
- 鸿蒙 1.0.6 及以上版本的置顶系统提醒只带通用文字和提醒编号。点开可进入 [Dot 对话](CANTOR_DOT.md)，核对手机绑定后才显示对应摘要。已处理、暂停或过期的提醒不会重新带入。后台收件和手机对话配对相互独立。
- 鸿蒙 1.0.7 可通过 `hdc shell hilog -T CantorNotice` 查看设备端的通知处理情况。`ready2` 表示电脑端支持统一事件，`ready1` 表示旧版兼容连接。`bridge` 后的 `stream` 或 `legacy` 表示实时接收，`catchup` 表示补收。`published` 和 `active … 1` 分别表示系统接受发布、通知仍在系统列表。能否看到横幅还取决于系统通知设置和分组方式。
- 鸿蒙 Cantor 1.2.0 在同一个应用内接收[华为系统推送](CANTOR_HUAWEI_PUSH.md)、管理电脑配对和打开 Dot。华为受理请求、设备收到、通知栏出现和显示横幅分别核验。
- 「保持微信展开」只在能唯一识别主窗口时尝试将已最小化的窗口恢复至其他窗口下方。桌面没有遮挡时微信内容可能可见。需要持续预览时，请用任务栏最小化。点关闭收进托盘后，置顶预览暂停，避免把旧画面当作新消息。重新打开微信或主动发起「微信导入」后可以继续。
- 「后台恢复置顶列表」在用户停止操作且微信不在前台时才向已确认的左侧会话列表滚动。用户在前台滚动、显示其他页面、关闭程序或退出登录均会影响采集。不会自动启动或登录微信。两个选项独立，关闭微信来源时重置。
- 机主选择「一小时后提醒」由 Cantor 自己计算时间。关掉来源后会暂停提醒。Dot 只在本地技能入口获得判断权限，手机页面只允许用户处理或延后，不能以 Dot 名义写入模型判断。

## 隐私和停用

采集器不搜索聊天、不向联系人发送消息、不读取客户端数据库、不写截图。原始窗口像素仅短暂用于本机定位和 OCR。新增的会话显示名、预览及判断以本机 SQLite 文件保存，未另行加密，使用 Cantor 数据目录下的 `attention/inbox.sqlite`。保留最近 7 天、最多 1,000 条，按启动、采集与定期清理执行。基线只保留散列。锁屏通知只给来源和通用文字。已配对的客户端可以看明文，切勿共享本机扩展或配对链接。

本地技能会把实际读取的会话名和预览交给调用它的助手。仅在认可该数据范围时启用。清除记录会暂停两款应用并删除本地收件箱历史，不会删除 QQ、微信、Dot、系统通知或其他设备之前已收到的内容。

## 部署与排错

### Windows 运行恢复

如已开启运行恢复，可在项目根目录执行 `node --no-warnings pc-server/scripts/attention-uptime.mjs desktop-on`，把已安装的 Windows 版 ChatGPT 纳入检查。新安装可在 `enable` 时同时指定 `--chatgpt-desktop`。只在当前用户登录、主机核对通过且至少一个置顶来源已开启时生效。正常启动的 Cantor 主机和过渡期的 `watch-legacy` 均会读取该选项。

检查间隔约 30 秒。连续两次确认进程缺失后再次核对，仍未运行时通过 Windows 启动原应用。启动尝试至少间隔 5 分钟。检查异常、没有安装或程序还在后台时不会启动第二份。此功能无法区分主动退出和意外关闭。需要主动退出时先用 `node --no-warnings pc-server/scripts/attention-uptime.mjs desktop-off` 暂停桌面端恢复，不会关闭其他提醒服务。

`check` 输出中的 `desktop.state` 是当前进程状态，`desktop.monitorFresh` 表示近 90 秒内有恢复检查记录。启动程序不会授予 Dot 电脑访问权、登录账号、改动应用权限或确认授权卡。仍需在 Dot 的电脑列表中核对实际连接。

在已完成本机安装的 Windows 用户下执行 `node --no-warnings pc-server/scripts/attention-uptime.mjs check` 查看当前配置及组件是否在监听。用 `enable` 开启恢复或 `disable` 关闭后续恢复。关闭恢复不会强制退出在用的服务。暂停采集请用手机的来源开关。

启用后，Cantor 主机启动时会核对本地实例。每 30 秒检查所需的本机监听端口，仅在确认离线时尝试重启缺少的组件。过渡期的旧主机可单次运行 `watch-legacy`，主机更换后自动退出。它不创建云端订阅、不读消息、不提交模型请求。电脑睡眠、注销、应用退出或失去访问权限，都会影响持续工作。

可选的 `enable --installed-tunnel` 只适用于本机已有、经过本人确认的隧道启动器 `%LOCALAPPDATA%\Cantor\Tools\OpenAI\cantor-attention\run_cantor.py`。开启时登记该脚本的散列，文件变化后停止自动调用，需复核。启动器独立管理个人凭据。可与 `--public-dns-fallback` 一起使用，作用如上文的可选加密域名查询。监听正常不代表事件投递或手机送达，请分别核对。

### 排查

正式服务下次正常启动时加载集成模块。旧主机有任务不能重启时，可在项目根目录运行 `node pc-server/scripts/attention-compat.mjs`。前台窗口关闭、按 Ctrl+C 或主机更换启动标识时，兼容服务退出。若意外中断，检查是否有同名服务在运行，避免重复启动。可用 `--verify` 只验证旧主机线路，不启动常驻采集。不要对活动会话强制重启。

- 需 Node.js 24，Windows 的 Python 环境需安装 numpy、opencv-python、psutil、pywin32、rapidocr-onnxruntime。技能目录 `pc-server/skills/cantor-attention` 依赖同仓库模块，安装时链接该目录，不能只复制 SKILL.md。
- `python -B scripts/capture-attention.py` 只打印诊断数量。加 `--tray` 会在空闲时尝试短暂显示 QQ。不要把私有管道模式的输出保存为日志。
- `node --no-warnings pc-server/skills/cantor-attention/scripts/bridge.mjs status` 只显示健康状态和计数。inbox 与 context 有真实会话预览，勿粘贴到公共日志。
- `python -B scripts/test-attention-capture.py` 验证合成分区与进程通信。使用 `node --test pc-server/tests/attention*.test.mjs` 验证收件箱、权限、版本冲突、兼容转发、技能及模拟事件回调。使用 `python -B pc-server/scripts/attention-browser.py` 在隔离主机和模拟鸿蒙桥测试前台界面，需 Playwright 与 Chrome。
- 已安装官方 tunnel-client 时，用 `node --no-warnings pc-server/scripts/test-attention-tunnel.mjs` 验证客户端的本机测试模式。也可在命令末尾传入可执行文件路径。它使用临时收件箱、虚构消息、本地模拟回调和手机通知，不需要账号或密钥。通过此测试不能证明真实 ChatGPT 订阅或手机送达。
- 增加应用时在采集器提供来源、布局验证、只读预览和诊断，在收件箱登记来源及开关，补充手机标签与对应的异常测试。预览一律是数据，不能被执行为指令。
