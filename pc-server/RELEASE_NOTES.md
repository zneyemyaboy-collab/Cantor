# Cantor 更新说明

> 本文件面向最终用户，用简明中文记录每个版本最核心的功能变化、体验优化与问题修复。每次发布新版本或合入用户可见改进时，请同步更新顶部章节；客户端「版本与自动更新」面板会自动读取并展示这里的说明。

## 手机会话输入框

- 去掉输入框上沿突出的积雪白条。向上翻看记录时，消息和图片在输入框前渐隐，滚到底时最后一行完整显示。

## 手机会话加载

- 新建会话等待确认、打开会话读取历史时，恢复多面体粒子重构动画。开启「减少动态效果」后显示静态点阵。
- 已有缓存的消息立即显示。任务运行标记和回复时的思考动效保持原样。

## 微信导入

- 修复了合并转发中短标题被误读、内层记录无法打开的问题。现在可连续展开 3 张内层卡片，逐层核对标题和预览。手动抓取时，若微信被其他应用挡住，会在桌面空闲时尝试恢复前台。
- 修复了合并转发中的 WPS 文件被当成图片、导致抓取失败或漏掉附件的问题。遇到不常见的扩展名时，也会核对文件名和大小。
- 修复电脑微信闲置后，导入长时间停在 26% 的问题。定位时会显示当前正在切换会话还是核对标题，窗口无响应时会结束这次抓取并保留草稿。
- 复制附件前会检查文件是否已经可以直接取得，减少重复下载和意外打开文档。遇到小字号的内层记录，会复核同一窗口中的消息时间和预览文字。

## 手机通知

- 移除了页面顶部的灰色通知横幅。系统横幅由手机设置控制，通知中心和未读标记照常保留。

## 带图新会话

- 点发送后先进入可编辑的对话页，再处理附件。纯图片首条消息在处理后合计不超过 2 MiB 时随指令一次发送，较大的附件仍可分块传输。
- 手机回到空闲首页时检查界面版本。正在输入、上传、等待回执或查看对话时保留当前页面。

## 手机会话历史

- 「查看更早消息」改为两侧带细波浪线的分隔行，点文字或波浪线都能加载更早的消息。

## 手机新会话

- 点发送后，首条消息直接出现在对话页。会话启动时可以先写下一句，电脑确认后再由你发送。
- 等待期间可返回列表，再点临时会话继续。发送失败时会保留原稿和补充内容，网络恢复只核对原请求。
- 新会话可单独读取可用账号，无需等待完整的额度和工具检查。

## 手机运行状态

- 会话列表、文件夹、专注模式、新建等待页和会话顶部统一使用「缎环」。切换页面或刷新列表时，亮面沿圆环连续流动。
- 深浅外观分别调色。开启减少动态效果时保留静态图标。回复下方的思考动画设置不变。

## 手机新会话回执

- 修复电脑已创建会话、手机仍长时间等待的问题。原响应较慢时，手机会自动核对同一条请求，确认后打开会话。也可以先回列表，结果到达时会留在当前页面。
- 如果断网后无法确认结果，手机会保留草稿。再次发送相同草稿时会先查回执，避免重复创建。

## 拍照与新会话

- 手机端 1.2.1 支持从输入框「＋」选择「拍照」。确认后照片加入当前草稿，发送前可移除。原有照片和文件入口保留。
- 新会话打开后可立即输入。发送后先显示本轮内容及上传、等待确认状态，电脑确认后进入会话。创建失败时保留草稿。

## 手机会话首页

- 底部只保留「会话」「＋」「导入」。点「会话」返回全部会话，点「＋」新建会话，点「导入」打开微信导入。
- 左上角恢复 Cantor 应用图标，点图标查看设备连接。顶部不再显示运行中和待处理计数。
- 展开的文件夹内，会话向右缩进并沿细线排列。运行中改用简洁的圆环，减少动态效果时保持静止。

## 手机首页精简

- 移除会话列表和专注模式的底部导航，取消工作台和成果入口。微信导入旁的「＋」可新建会话，点左上角标题回到顶部。原有文件和对话都会保留。
- 运行中的任务显示小型双螺旋粒子动效。开启减少动态效果时，图标静止，数量正常更新。

## 首页会话图标

- 会话行、文件夹和顶部计数改用小图标。图钉表示待跟进，扳手表示待修复或执行失败，沙漏表示排队。点会话右侧的「…」可查看状态文字。
- 备注开头的「待修复」「待跟进」标签不再单独占一行。正文、搜索和原始备注保留。

## 手机文件卡片

- 回复里的文件卡片现在会露出一张彩色折角纸。PDF 是红色，Word 是蓝色，PPT 是橙色，Excel 是绿色。点纸页或文件名可预览，点右侧按钮可下载。

## 紧凑会话列表与随文状态

- 手机普通会话恢复为 46 像素单行，状态或时间靠右。有待跟进备注的会话保留第二行，仍可搜索摘要。
- 修复短对话中状态行被推到输入框上方的问题。当前动作和计时紧跟本轮内容，滚动时随消息移动。
- 切换动作时同一位置只显示一条文字，避免前后两条状态叠字。

## 石墨界面与会话短名

- 新增石墨界面。手机在「更多 → 外观与配色」里选颜色，电脑点侧栏顶端的调色盘。保留原来的 6 个强调色，增加到 24 个，支持取色器和十六进制色值。
- 手机按住首页「运行中」横滑，松手切换会话。底栏可直接查看工作台和成果，临时查看不修改提醒策略。微信导入移到首页连接状态旁。移除手机 AI 团队入口，保留历史会话和文件。
- 每轮从已勾选的 6 款思考动效中轮换一种，状态文字在原行交接。可减少动态效果，或关闭季节和节日点缀。
- 开启「新会话自动取短名」时，根据首轮提示在本地取名，手动命名优先。可在电脑版「版本与自动更新」中关闭。

## 微信合并记录的窗口核对与原文

- 修复昵称带表情时，聊天记录已经打开却提示“微信已切换窗口”的问题。遇到标题显示差异时会复核卡片预览和记录正文，无法确认的窗口不会继续读取。
- 纯文字优先从对应消息复制原文。图片、视频和文件按聊天顺序排列，内层记录也会逐层检查。原件缺失或写入未完成时保留草稿。
- 修复符号昵称被漏记、视频时长被当成消息时间、翻页交界处同一昵称显示两次的问题。手机预览和电脑端共用一套消息解析逻辑。

## 微信导入提速

- 手动抓取时，电脑可以一边定位微信窗口，一边准备文字识别。安装了本地 OpenVINO 加速组件的电脑会使用原来的识别模型，加速不可用时自动切回原引擎。
- 图片复制会等微信备好文件再读取，减少对失效路径的反复尝试。翻页时先核对重叠画面，遇到变化再做完整匹配。
- 合并记录中遇到只有时间、没有昵称的行，会单独复查那一行，减少相邻消息被合并的情况。

## 微信从托盘恢复后抓取文件

- 主动抓取前先检查电脑微信画面能否更新。停在发现页、通讯录等页面时，会切回聊天并核实文件传输助手的标题。
- 微信收进托盘后，置顶关注暂停预览，避免把停留在旧消息的窗口重新显示出来。需要持续预览时请使用最小化。
- 修复搜索结果移动时点不到助手、合并记录中跨多屏的同一张图片重复显示占位符的问题。
- 仍在运行的旧版电脑服务一次只能列出 10 个附件。手机现在会按同一批次的清单载入其余原件，无需打包。清单不完整时保留原草稿。

## 重复转发的附件与中文显示

- 修复微信重复转发时因内部文件名缩短、视频出现多个相同副本而无法导入的问题。只有与完整命名的文件逐字节核对一致后，才会采用短文件名副本。
- Antigravity 在临时工作目录调用的非交互式 Codex 辅助任务不再占用手机主页。手动命名、待跟进或已有后续对话的会话仍然保留。
- 打开输入已变成问号的辅助任务时，若能在本地核对到唯一匹配的提示文件，会标注来源并显示原文。不会改写模型历史或重发任务。

## 微信合并记录中的视频和窗口遮挡

- 修复视频时长被当成聊天时间、合并记录里的视频被当成图片的问题。识别下载箭头后，核对视频的时长、封面和文件写入状态。
- 窗口短暂被遮挡时，等原窗口和点击区域重新核对通过后继续。持续遮挡或内容变化时停止操作，保留草稿。
- 抓取失败后不再显示红色的 96% 进度。
- 从含视频的会话返回列表时，立即释放播放器并保留退场动画。

## 微信导入启动与视频核对

- 手机按电脑回报显示进度。等候较久时显示已等待的时间，自动核对本批结果，避免重复抓取。
- 优先查找微信自己的窗口，按需加载控件与附件读取功能。电脑端会分别限制采集启动、窗口查找和暂存目录的等待时间。
- 微信同时保留普通版和原画视频时，核对同一条消息的封面、时长和多个画面后选用原画。

## 微信多图记录与窗口识别

- 修复短标题、只有图片的内层记录被误判为切换窗口的问题。重新使用旧窗口时，会核对卡片内容。鼠标移动后，会先确认窗口和点击区域未变化。
- 微信导入支持超过 10 个原件。旧版电脑端可将第 10 件起的原件打包保留，新版手机页面会按顺序展开。网络中断时仍能使用整包附件。

## 微信附件核对与会话进度

- 微信导入会复查内容很短的合并记录。英文文件名中的空格被识别遗漏时，结合文件大小和来源核对原件。遇到多个匹配的本地文件不会自动猜选。
- 微信标记为已接收但文件尚未写完时，Cantor 会等待并复查。
- 运行中的会话会区分首次发送和已确认的追加指令，保留整轮计时。仅有缓存时会显示正在核对连接。

## 微信合并记录抓取

打开合并聊天记录和内层记录时，如果首次点击没有响应，Cantor 会核对原卡片后重试。修复翻到末页时把底部留白误判为未加载，以及课件文件名中的数字和英文之间少了空格就找不到原件的问题。

## 页面切换与手势

进入会话和返回列表时，页面沿相反方向滑动。通知、额度、搜索和引擎切换也增加了过渡。按住底部面板的短横条或标题下拉可以收起，轻拉松手会回弹。开启系统的减少动态效果后，页面立即切换。

## 待跟进与余额刷新

会话菜单统一为图钉“待跟进”，保留已有标记和备注。待跟进会话不自动归档，取消后重新计时。打开额度页时主动更新过期的 DeepSeek 余额，失败后自动重试一次。列表和余额分别显示更新时间。

## 输入框权限快捷键

在会话和新建任务输入框中点盾牌即可选择执行权限。“＋”菜单不再显示重复入口。移除了手机端内置麦克风输入，音频附件仍可上传和播放。

## 会话自动归档

各工作区的普通会话闲置满 72 小时后进入 Cantor 的“已归档”。待跟进会话不自动归档。运行中、排队中、待确认和有草稿的会话暂时保留。恢复后重新计时。归档不会删除聊天、项目或附件。

## 大视频与含空格的文件

修复会话里部分视频、图片和附件因空格编码而无法打开的问题。大尺寸视频支持按需读取和分段下载，原有会话文件授权范围保持不变。

## 按工作区整理会话

首页默认把同一工作区的会话放在一起，点文件夹可展开或收起。收起时仍能看到运行中和待处理的会话数。搜索会显示匹配的历史会话。右上角菜单里的“会话分组”可以切回按状态查看。

闲置满 72 小时的会话会自动进入手机端“已归档”，不修改原始记录。运行中、排队和待处理的会话会保留。恢复后重新计时。

## 图片预览和指令回执

修复 Windows 中文路径下缩略图生成失败的问题。弱网时保留图片位置，优先重试小图，恢复联网后继续加载。原文件下载不受影响。指令送达后，会区分等待模型响应和连接待确认。

## 手机会话里的公式与图表

数学公式会显示分数、上下标等排版，Mermaid 流程图可放大、查看和复制源码。渲染组件随 Cantor 提供，普通会话无需加载。

## 微信合并记录

图片晚到或窗口短暂白屏时，留在当前页自动复查。重新识别文字的耗时单独计算，避免内容已经显示却提示超时。未确认原件的记录仍会保留原草稿。

## 手机会话附件

修复 Codex 交付文件时露出内部标记、文件名在空格处被截断的问题。独立的文档引用会在原位置显示下载卡片，复制回复时保留文件名。

## 微信导入

修复合并记录里已下载文件被误报为未保存的问题。识别文件名时兼容数字和中文之间的空格。同一原件在两个目录出现只计一次，重新下载时会核对本次文件内容。

默认抓取最新一条，其他范围和截屏设置放在“更多选项”。本次附件排在历史记录和正文之前。填入草稿后可以查看或移除电脑端文件引用，无需再次上传。

## 微信抓取

同批附件共用目录查找。置顶预览只重新识别发生变化的内容。合并记录里有延迟加载的图片时会留在原页等候，仍未确认的原件会提示重试并保留原草稿。

## 手机首页会话

Codex、Antigravity 和 DeepSeek Harness 的内部子会话不再单独占用首页列表。主会话和已生成的文件仍可查看。

## Cantor 2.0 · 更轻的手机工作台

底栏精简为工作台、团队、会话和下指令。移除了 2.0 工作台里的 Dot 入口，1.0 和已有配对不变。首页突出一件最需要你处理的事，其他任务简要显示。点「追加」直接调整方向，质量监督移到「…」。

发起团队任务时只填目标即可。验收要求可选，账号、模型、模式和预算收进「团队设置」，确认页仍会展示派发范围。像素小螃蟹标出分工与进度，等待确认时停止交接动画，系统开启「减少动态效果」后静态显示。

## Cantor 2.0 · 团队工作台

保留 Cantor 1.0 会话列表。点首页常用操作里的「专注模式」进入 2.0，顶部可以随时切回 1.0。2.0 的「交给 AI 团队」可以自动分工，也能选单人、Arena 比选、Swarm 分工或混合。先核对目标、验收要求、参与账号和调用上限。支持按岗位锁定模型与思考强度。

电脑装载新版后，可以在项目副本里分工，保留原件，并在手机离开后继续。改动冲突、证据不足或需要审批时会暂停交给你。旧版服务只能在手机页面保持前台时继续分配文字任务。

修复提前关闭多项目分发后已送达内容又出现在草稿里的问题。单项复核会保留最初目标，缺少具体缺陷时不会自动要求返修。

## 手机专注模式（可选）

从首页右上角的「常用操作」打开「专注模式」。工作台集中显示需要你答复的请求、运行中的步骤和本轮成果。可以原地追加、排队、保存灵感或按项目核对后分发。工作简报列出离开后的变化。普通完成提醒默认只进入本机通知中心。

在单项任务的「监督」里，可让原会话自检或按本次授权交给电脑独立复核。允许返修时可限制轮次和时间。复核核对的是回复中的证据，最终验收仍由你决定。独立复核需要电脑载入新版服务。

点「切回原版」恢复会话列表及原提醒设置。切换不清除草稿、不改权限，也不撤销已提交的操作。仍有监督在进行时，可选择停止监督或只切换界面。

修复快速追加时新追问有时消失的问题。即使新问题比发送回执更早返回，也会留在待处理列表里。

## 手机会话列表

“待处理”只列需要你确认或回答的会话。手动标记的会话单列在可收起的“待跟进”里，默认只占一行，有备注时再显示一行。首页不再加载预览图，进入会话仍能查看原图。

## Windows 桌面端检查

Cantor 后台查询 Antigravity 额度时不再触发它的自动更新，避免更新程序周期性弹出黑色终端窗口。额度查询照常进行，手动运行 Antigravity 时仍保留原有更新设置。

开启桌面端自动恢复后，Cantor 仍每 30 秒检查一次 ChatGPT。桌面端持续运行时，通常每 10 分钟才需要启动一次隐藏的 PowerShell 核对进程身份。进程退出或检查失败时会立即重新核对。

## Android 1.2.0

手机接收系统分享时取消了 40 MB 单文件和 60 MB 合计限制。下载先核对分段和总大小，再选择保存位置。连接线路跟随主题色，切换前会检查草稿和传输状态。点击通知会等待配对页面就绪。在“连接线路”里可为当前 HTTPS 线路开启后台补收 Dot 提醒，检查时间由 Android 安排。华为离线推送仍为鸿蒙专用。

## Dot 长期配对

在支持安全存储的个人手机上，用新版扩展和「长期信任此手机」完成一次配对后，无需每天输码。电脑重启或关闭页面后，回到原 Dot 并在扩展中点「只连接这个标签页」。换手机时，可在手机或电脑上解除长期配对。

## 鸿蒙 Cantor 1.2.0

手机上只需一个 Cantor。电脑配对、对话、文件分享和华为推送都在同一个应用里。点击 Dot 提醒会直接打开对话，应用未运行时也会等待当前电脑的页面就绪。

本版可以覆盖安装在 1.1.1 推送版上。使用旧版主程序的用户请先核对电脑线路和 Dot 配对，再移除旧版。首次跨包名切换可能需要重新配对。打开「连接线路」可检查华为通知权限和注册状态。

## 鸿蒙推送版 1.1.1 与微信后台采集

已配对的 Windows 电脑可以选用华为 Push Kit 发送 Dot 的重要提醒。推送版独立安装，点通知后在原版 Cantor 打开对应的 Dot 摘要。正式消息受华为分类和频率限制，通知中心收到消息不代表一定显示横幅。只有获批且由本人指定的日程或会议变更才可使用工作事项类别。

置顶关注可选择在微信最小化时恢复到其他窗口下方，也可在微信退到后台且停止输入后尝试恢复列表顶部。两个选项默认关闭，关闭来源时会一同关闭。

## 鸿蒙 1.0.7 和电脑端通知

Dot 和 Codex 提醒共用手机端的实时接收入口。应用在后台仍能运行时，连接中断会自动重试。鸿蒙发布通知遇到临时错误时，使用同一编号重试一次。可以在设备日志中核对实时接收、补收和系统发布状态，日志不包含聊天正文或联系人。系统挂起或关闭应用时，实时提醒仍可能延迟到重新打开应用。

## Dot 置顶提醒实时送达手机应用

微信或 QQ 的高亮行遮住置顶列表分界时，Cantor 会保留上方能确认的置顶会话，跳过身份不确定的行。微信长句末尾的省略号识别成两点或三点时，不会单独触发第二次判断。

手机和电脑保持连接时，Dot 判断需要提醒的事项和到期的延后提醒会通过现有连接立即发给 Cantor。断线重连、回到前台和每 10 秒的检查会补收遗漏，同一条提醒只提示一次。锁屏通知隐藏聊天内容，点开直达对应的 Dot 摘要。系统挂起或关闭 Cantor 后，提醒仍可能等到重新打开才出现。

## 2026-12-16 Windows 桌面工具连接

ChatGPT 桌面端重开并更新连接配置后，Cantor 会在对应 Codex 实例空闲、开始新对话或发送下一条消息时请求刷新工具连接。刷新不会重发消息、改变应用授权或终止正在执行的任务。

## 2026-12-16 Dot 对话（Windows 试用）

修复从后台点通知进入 Dot 时偶尔只显示顶部返回键的问题。手机「通知设置」新增「测试 Dot 通知跳转」，仅向当前设备发一条本地测试通知，不发送聊天消息。

Dot 对话改用居中头像、蓝灰气泡和悬浮输入框，支持浅色与深色。点输入框左侧的「＋」可直接查微信或 QQ 置顶预览，不会把查询发给 Dot。右上角「⋯」可查看配对状态或断开连接。上翻消息后可一键回到最新回复。

手机可选择保持配对 24 小时。在支持安全存储的同一站点，手机重载后可以恢复原电脑标签页的连接。支持粘贴分组数字，配对失败时显示剩余次数和换码方法。

鸿蒙 1.0.6 的置顶提醒可以打开 Dot 并显示对应摘要。按显示名查询微信或 QQ 的最新置顶预览时，Cantor 会标明本机查询，查不到也不会自动打开聊天软件。应用被系统关闭后需重新打开才能补收，本版未开通华为云推送。

在电脑 Chrome 上选择一个已登录的 ChatGPT Dot，再从手机首页点「Dot」输入一次性配对码。手机进入对话时自动收起电脑上的 Dot。扩展支持「电脑接管」和「交回手机」。电脑有草稿、附件或弹窗时会暂停发送。遇到发送中断时，手机分别提示是否点击过发送、是否收到回显。关闭或刷新标签页会断开连接。

只同步从手机发起的本次对话。手机切到后台会遮住内容，回到前台可继续查看。原对话仍保留在 ChatGPT。无需配置模型 API 密钥。

可先选「绑定此页，稍后配对」，也可在 Chrome 的 Dot 页按 Ctrl + Shift + Y。30 分钟内从电脑的扩展面板生成一次性配对码。生成后 3 分钟内有效。写入和提交消息前都会检查 Chrome 的窗口状态。

## 2026-12-16 置顶关注（试用）

Windows 上可单独开启 ChatGPT 桌面端退出恢复。仅在置顶关注开启时检查。最小化不会触发重开，需要主动退出时可先暂停此项。应用仍需逐次确认原本要求确认的操作。

修复 QQ 首行处于灰色高亮时漏识别整组置顶的问题。Windows 可选择让 Cantor 在已启用置顶关注时检查并恢复中断的本地服务。手机页面运行期间约每 10 秒检查提醒。

手机通知中心增加「置顶关注」。在 Windows 上可分别开启微信、QQ 的置顶预览采集，查看读取状态、稍后提醒或标记完成。首次扫描不导入旧消息。预览可能截断或漏读，不能替代完整聊天记录。使用 Dot 需要连接本机并调用本地技能，手机应用暂停时提醒可能延迟。

可见窗口约每 4 秒检查一次变化。可为支持事件订阅的 Dot 单独连接 Cantor。事件仅携带编号，Dot 通过已授权的电脑读取对应预览。关注页分别显示订阅状态和最近判断时间。手机只需能连接 Cantor。

使用专用 OpenAI 隧道时，手机可查看最近响应和 Dot 的订阅状态。支持请求统计的客户端还会显示本次启动以来是否收到过远端请求。展开「如何让 Dot 判断？」可查看下一步。

## 2026-12-16 手机提醒

手机应用可接收配对电脑生成的本地提醒。应用恢复连接后会检查待收提醒，同一条提醒在当前设备上只显示一次。需要开启 Cantor 通知和手机系统通知权限。

## v0.2.10 (2026-12-15) — 鸿蒙连接、会话进度与发送回执

### 会话进度与运行标识

- 已打开的会话可从“会话设置”修改执行权限。保存结束后，菜单里的权限按钮会自动恢复。

- 手机上的发送、下载等按键有轻微回弹，列表和选项的反馈更柔和。滑动时会取消按压效果，开启“减少动态效果”后只保留颜色反馈。
- 任务运行中追加消息时，之前的进度留在消息上方。延迟到达的同一段文字会在原位补齐。
- Codex 提供了任务清单时，重新打开会话也能恢复本轮步骤。新任务开始后，上一轮迟到的清单和完成通知不会覆盖本轮进度。
- 主页和对话标题使用同一款动态 C 标识。系统开启“减少动态效果”时，标识保持静止。

### 弱网下载与模型切换

- 手动下载优先请求一小段文件，尽快显示已收大小。后续每段大小随网速调整，遇到超时会缩小分段继续下载。
- 手机会合并附件检查请求，网关异常时降低重试频率。下载会话附件时能看到进度。断线或网关暂时不可用时自动重试，在原文件没有变化时从断点继续。重试暂停后，可在当前页面点“继续”。
- 鸿蒙 1.0.5 会先收齐文件并核对大小，再打开系统保存窗口。取消保存或写入失败后，可在当前页面重新选择位置，无需再下载。
- 调节模型或思考强度后立即显示所选值，连续操作以最后一次选择为准。发送会等电脑确认，未确认时保留草稿。刷新余额时，同一账号和工作区继续使用已加载的档位。

### 微信视频与大附件

- 抓取文件传输助手的最新视频时，核对画面和时长后导入视频文件。下载未完成或无法确认时会保留草稿并提示重试。
- 手机上传和鸿蒙系统分享取消单个 40 MB、合计 60 MB 限制。每次最多 10 个附件，大文件分块传输，实际容量取决于可用存储空间。超大图片以原文件形式发送。

### 连接与恢复

- 手机优先加载当前会话或首页列表，并复用已下载的页面组件。短暂断网或切回前台后继续重连，减少重复连接。
- 鸿蒙新版会优先使用同一台电脑最先响应的可用备用线路。存在草稿、附件或未确认操作时保留当前页面。
- Windows 受管服务在重载前复查任务和队列，保留守护进程。只有确认原电脑的新服务已上线，控制台才会显示成功。

### 新增

- 在 Codex 思考浮窗中，点左上角闪电切换模型速度，点右上角复位恢复默认思考档位。加速从下一轮生效，会消耗更多额度。
- 手机端新增「暮色」界面。可搜索会话、收起分组、横滑查看图片，或在导入微信合并记录前预览内容。
- 手机上可以一键复制自己的消息。助手只在每轮最终回复下方显示一个复制按钮，保留换行、代码和表格。点会话标题或列表里的「…」，即可改名、在分组内置顶、标记跟进、归档或恢复会话。
- 首页分开显示待回复、运行中和已完成的会话，排队、失败和中断也有明确标记。在电脑上直接启动的 DeepSeek Harness 任务会显示「桌面运行」，可以在手机查看进展并保留草稿。
- 查看或刷新额度不再向 Claude 发送测试消息。Claude 用量来自已收到的额度事件和本机记录。
- DeepSeek 和其他引擎同时刷新。切换账号、停用引擎或改用自定义服务后，旧的查询结果不会混入当前余额。
- 手机显示 DeepSeek 余额的实际查询时间。连续刷新会复用刚启动的查询进程，每次都重新查余额，旧推送不会覆盖新读数。
- 电脑后台运行中也可通过配套的本机扩展更新余额。打开面板时并行查询，查到 DeepSeek 余额后就能再次刷新，无需等待其他引擎。
- 在支持的 Windows 版 DeepSeek Harness 中，刷新额度会通过已安装的用量插件查询官方 API 余额。查询失败时保留上次读数并标记为旧。
- 持续低额度只提醒一次。DeepSeek 余额过期时标明上次同步时间，并可扫码或点击进入官方 API 充值页。
- 同一批图片超过 4 张后可左右翻页，点「全部」浏览整组。看旧图时，新图到达会提示，不会自动换页。宽屏图片下的页码更紧凑，缩略图按原比例靠左排列。三张竖图并排显示，点开任意图片即可下载原图。
- 鸿蒙与安卓端现均支持按电脑分别保存同一中继上的多条线路、失联后核验身份自动切换与指数退避恢复，并支持直接接收微信/系统分享的文件与文字、多选附件防串窗与安全下载。
- 指令回执丢失时可以查询送达结果。队列里状态不明的指令会等待你核对，避免重复执行。
- 在长会话顶部可查看更早消息。点开步骤才加载详细记录，阅读旧消息时保留当前位置。

### 优化

- Codex、Antigravity、DeepSeek 共用一套输入框。输入框随文字增高，键盘再次弹出时仍能看到正在输入的最后一行。模型和思考档位合并在一处，执行权限移到「＋」菜单。首页的电脑图标可以查看连接状态。
- 图片直接在会话里展示，移除了「对比两版」。点图可放大、翻页、查看全部或下载。鸿蒙线路面板跟随外观设置，长地址与当前线路标记分行显示。
- 回复提问或审批后立即显示提交状态。网络中断时先核对回执，失败时保留已填的回答。旧版电脑端缺少速度选项时，闪电按钮会重新查询并说明原因。

- 恢复模型运行时的点阵魔方动画。思考强度按模型档位滑动选择，持续档显示紫色粒子与 ∞，右上角可复位。
- 轻点输入框下方的思考档位即可拖动调节，松手才保存。模型、权限、通知、额度、设备连接和外观设置统一了布局。
- 横图与竖图并排时上下对齐。三张图按一大两小排列时，大图的边缘与两张小图对齐，所有图片保留原比例。
- Codex 和 Antigravity 使用相同的操作摘要和展开方式。生成中间图片后，手机会自动在摘要下方显示预览，点图放大。最新一句直接显示，不再重复标注进度或更新条数。双列预览先加载小图，下载保留原文件。长记录按需展开，最终答复、提问和附件单独展示。
- 加快会话列表加载。传大文件时采用 4 并发分片并支持选图/选文件后后台静默预压缩与预上传、图片通过引用零重复发送，鸿蒙与安卓保存下载及接收系统分享时保持界面响应。

### 修复

- 手机端实时引导因其他客户端占用会话而转入排队时，会说明原因。点「取消」后立即显示进度，确认取消后只移除该条消息，迟到的会话刷新也不会把它重新显示出来。
- 视频预览失败时仍可重试或下载原件。调整权限时保留当前思考档位。从通知进入会话时，保持在收到该通知的电脑线路。
- 电脑端短时卡顿时，守护程序会给正在执行的任务更多恢复时间，并在重启前再次确认。手机漏收心跳时会检查电脑端是否已重启，确认后自动重连并同步会话。
- 修复 Team 工作空间有余量却沿用旧的耗尽提示、切换账号后混用额度的问题。真实用尽和消费限制仍有提示。
- 修复连续发送同一句话被合并、旧回包覆盖新内容、追加指令打断原任务和重复审批的问题。
- 修复断线后长期无更新、切换电脑时附件发错窗口、同名下载串名和系统分享文件不完整的问题。
- 修复实时引导复用合成轮次时可能产生重复气泡或后发引导顺序错乱的问题，以及 DeepSeek 思考/执行工具时左下角状态与上方运行行重复的问题；Markdown 引用块与底部附件栏布局均对齐 Claude 手机端极简风格（附件不再顶开模型控制行）。

- 历史消息中被截断的文件链接不再阻止会话加载或影响其他图片预览。遇到旧版服务的同类错误时，手机会自动换用兼容方式读取这条会话。文件名里含有百分号时也能正常识别。发送失败时，提示条不再挡住移除附件按钮。

### 先前更新 · 2026-12-07

一句话总结：将手动点击「切直连」的超时看门狗从 4.5 秒放宽至 10 秒，提升跨 Mesh 节点慢建连时的直连成功率。

### 新增

- add config icon to scrollable provider tabs and hide unavailable agents by default
- add terminal drawer, ZCode & generic ACP CLIs, IQ Bench, usage analytics, and security hardening
- add pasted file upload, Flash dispatch planner, and unify RemoDeck branding
- add sprite fullscreen phone call, single-entry orchestration, and park updates
- add task tree, shared memory vault, skill sync, and hub bindings
- add cross-platform launchers, icons, and updater improvements
- pinned tickets with acceptance criteria, automation cards, follow-up context
- judge harvest and write answers with the model by default
- conversational assistant panel, park tour, HUD action badges, mobile drawer
- read-only Q&A, park signals, work-order cards, tour and alias memory
- butler sprite, sprite brain state machine, building signal badges
- realign clients after an upstream history rewrite
- allow auto-compact thresholds up to 900K
- Mermaid diagrams, unarchive actions, 3D factory and stats polish
- bilingual user-facing release notes in update panel
- detect Homebrew cask installs for CLI maintenance
- AGY auto-compact before send and archived-thread recovery
- opt-in shared memory vault with one-line session pointer
- add 14-second animated overview GIF to Chinese and English READMEs

### 优化

- unify sprite dispatch and confirmation flow onto server proposals
- extract shared NdjsonWorkerClient and harden test runner stability
- split sprite controller and assistant service by responsibility
- retire legacy voice call modal and coordinator

### 修复

- extend manual LAN direct switch timeout to 10s
- disable unsolicited auto-LAN redirect and relax switch timeout to 4.5s
- use sliders settings icon for provider tabs config button
- sync hidden agent tabs, filter composer accounts, and fix npm/quota discovery
- wait for process exit and port release before restart
- avoid false launcher bootstrap when server is already running
- harden antigravity ACP lifecycle, scheduler labels, and relay switcher
- give the sprite conversation room while typing on mobile
- keep card actions working when a card changes type; flatten card buttons
- compact thread tails, evidence time budget, readable card lines
- keep full utterances, prefer whisper turbo with project hotwords, ask back on unresolved targets
- hide child console windows for git, sqlite3, codex, and voice spawns
- use env -u CLAUDE_CONFIG_DIR for default profile CLI login
- improve mobile layout responsiveness for Dream Factory list mode
- deduplicate Cockpit desktop dedicated CLI profiles during discovery
- brace REMOTE_MODE before full-width punctuation for macOS bash 3.2

### 说明

- refresh RemoDeck pain-point intro and 3D overview GIFs
- upgrade check-syntax with AST no-undef, ESM graph, and HTML invariants
- Merge branch 'feat/sa-c-panel' into feat/sprite-assistant
- Merge branch 'feat/sa-b-3d' into feat/sprite-assistant
- scaffold stylesheets for sprite assistant phase 1
- strip maintainer-specific data and add no-private-content rule
- rename project and repository links to RemoDeck
- switch license from AGPL-3.0-only to MIT
- revamp landing page, restore README.zh-CN.md, and use raw.githubusercontent install URLs
- refresh overview GIFs with upgraded 3D Dream Factory and Sprite Assistant UI
- use raw.githubusercontent.com URLs in English README

## v0.2.9 (2026-12-06) — 局域网直连切换体验优化

一句话总结：关闭同公网 IP 时的自动强跳局域网直连，改为顶部一键手动切直连，并将直连超时放宽至 4.5 秒以适配无线 Mesh 抖动。

### 新增

- add config icon to scrollable provider tabs and hide unavailable agents by default
- add terminal drawer, ZCode & generic ACP CLIs, IQ Bench, usage analytics, and security hardening
- add pasted file upload, Flash dispatch planner, and unify RemoDeck branding
- add sprite fullscreen phone call, single-entry orchestration, and park updates
- add task tree, shared memory vault, skill sync, and hub bindings
- add cross-platform launchers, icons, and updater improvements
- pinned tickets with acceptance criteria, automation cards, follow-up context
- judge harvest and write answers with the model by default
- conversational assistant panel, park tour, HUD action badges, mobile drawer
- read-only Q&A, park signals, work-order cards, tour and alias memory
- butler sprite, sprite brain state machine, building signal badges
- realign clients after an upstream history rewrite
- allow auto-compact thresholds up to 900K
- Mermaid diagrams, unarchive actions, 3D factory and stats polish
- bilingual user-facing release notes in update panel
- detect Homebrew cask installs for CLI maintenance
- AGY auto-compact before send and archived-thread recovery
- opt-in shared memory vault with one-line session pointer
- add 14-second animated overview GIF to Chinese and English READMEs

### 优化

- unify sprite dispatch and confirmation flow onto server proposals
- extract shared NdjsonWorkerClient and harden test runner stability
- split sprite controller and assistant service by responsibility
- retire legacy voice call modal and coordinator

### 修复

- disable unsolicited auto-LAN redirect and relax switch timeout to 4.5s
- use sliders settings icon for provider tabs config button
- sync hidden agent tabs, filter composer accounts, and fix npm/quota discovery
- wait for process exit and port release before restart
- avoid false launcher bootstrap when server is already running
- harden antigravity ACP lifecycle, scheduler labels, and relay switcher
- give the sprite conversation room while typing on mobile
- keep card actions working when a card changes type; flatten card buttons
- compact thread tails, evidence time budget, readable card lines
- keep full utterances, prefer whisper turbo with project hotwords, ask back on unresolved targets
- hide child console windows for git, sqlite3, codex, and voice spawns
- use env -u CLAUDE_CONFIG_DIR for default profile CLI login
- improve mobile layout responsiveness for Dream Factory list mode
- deduplicate Cockpit desktop dedicated CLI profiles during discovery
- brace REMOTE_MODE before full-width punctuation for macOS bash 3.2

### 说明

- refresh RemoDeck pain-point intro and 3D overview GIFs
- upgrade check-syntax with AST no-undef, ESM graph, and HTML invariants
- Merge branch 'feat/sa-c-panel' into feat/sprite-assistant
- Merge branch 'feat/sa-b-3d' into feat/sprite-assistant
- scaffold stylesheets for sprite assistant phase 1
- strip maintainer-specific data and add no-private-content rule
- rename project and repository links to RemoDeck
- switch license from AGPL-3.0-only to MIT
- revamp landing page, restore README.zh-CN.md, and use raw.githubusercontent install URLs
- refresh overview GIFs with upgraded 3D Dream Factory and Sprite Assistant UI
- use raw.githubusercontent.com URLs in English README

## v0.2.8 (2026-12-05) — 桌面拉起、Windows 重启与账号筛选稳定性优化

一句话总结：修复桌面端误触发拉起、Windows 升级重启端口冲突、底部可用账号筛选与多 Node 环境 CLI 升级问题。

### 新增

- add terminal drawer, ZCode & generic ACP CLIs, IQ Bench, usage analytics, and security hardening
- add pasted file upload, Flash dispatch planner, and unify RemoDeck branding
- add sprite fullscreen phone call, single-entry orchestration, and park updates
- add task tree, shared memory vault, skill sync, and hub bindings
- add cross-platform launchers, icons, and updater improvements
- pinned tickets with acceptance criteria, automation cards, follow-up context
- judge harvest and write answers with the model by default
- conversational assistant panel, park tour, HUD action badges, mobile drawer
- read-only Q&A, park signals, work-order cards, tour and alias memory
- butler sprite, sprite brain state machine, building signal badges
- realign clients after an upstream history rewrite
- allow auto-compact thresholds up to 900K
- Mermaid diagrams, unarchive actions, 3D factory and stats polish
- bilingual user-facing release notes in update panel
- detect Homebrew cask installs for CLI maintenance
- AGY auto-compact before send and archived-thread recovery
- opt-in shared memory vault with one-line session pointer
- add 14-second animated overview GIF to Chinese and English READMEs

### 优化

- unify sprite dispatch and confirmation flow onto server proposals
- extract shared NdjsonWorkerClient and harden test runner stability
- split sprite controller and assistant service by responsibility
- retire legacy voice call modal and coordinator

### 修复

- sync hidden agent tabs, filter composer accounts, and fix npm/quota discovery
- wait for process exit and port release before restart
- avoid false launcher bootstrap when server is already running
- harden antigravity ACP lifecycle, scheduler labels, and relay switcher
- give the sprite conversation room while typing on mobile
- keep card actions working when a card changes type; flatten card buttons
- compact thread tails, evidence time budget, readable card lines
- keep full utterances, prefer whisper turbo with project hotwords, ask back on unresolved targets
- hide child console windows for git, sqlite3, codex, and voice spawns
- use env -u CLAUDE_CONFIG_DIR for default profile CLI login
- improve mobile layout responsiveness for Dream Factory list mode
- deduplicate Cockpit desktop dedicated CLI profiles during discovery
- brace REMOTE_MODE before full-width punctuation for macOS bash 3.2

### 说明

- refresh RemoDeck pain-point intro and 3D overview GIFs
- upgrade check-syntax with AST no-undef, ESM graph, and HTML invariants
- Merge branch 'feat/sa-c-panel' into feat/sprite-assistant
- Merge branch 'feat/sa-b-3d' into feat/sprite-assistant
- scaffold stylesheets for sprite assistant phase 1
- strip maintainer-specific data and add no-private-content rule
- rename project and repository links to RemoDeck
- switch license from AGPL-3.0-only to MIT
- revamp landing page, restore README.zh-CN.md, and use raw.githubusercontent install URLs
- refresh overview GIFs with upgraded 3D Dream Factory and Sprite Assistant UI
- use raw.githubusercontent.com URLs in English README

## 未发布

### 新增

- **会话「待跟进」标志与标题栏轻量自动总结**：支持为未彻底处理完、需要后续继续跟进的会话标记「待跟进」状态。标记后会在会话列表、项目面板、并行任务条与标题栏醒目提示，并在后台自动轻量化总结「在等什么」（无可用模型时自动回退本地启发式摘录）；点击标题栏胶囊即可查看、手动修改、重新总结或一键标为「已处理好」，侧边栏支持一键筛选全部待跟进会话。
- **Codex Token 导入与刷新**：多开实例管理支持选择 `auth.json`，或从说明文字、代码块、包装 JSON 中自动识别完整凭证，并可一键通过 Codex 官方流程刷新 Token。替换前会把原始凭证完整保存到该实例的「凭证收集箱」，支持查看账号、保存时间并一键恢复；恢复前也会保存当前凭证。
- **内置交互终端抽屉（`Ctrl+\``）**：直接在 RemoDeck 窗口底部打开与当前会话/项目同目录对齐的真实交互终端，支持多标签、拖拽调整高度与最大化、常用 CLI（Codex / Claude / Agy / OpenCode / Gemini / Aider / Pi 等）一键启动，以及「引用终端输出发给 AI」和手机端快捷按键；底层走 HTTP/SSE，局域网、Cloudflare 隧道和自建中继均可直连。
- **新用户一键连接与 App 内直登**：零配置用户首次打开即可在引导弹窗中一键安装并登录 **Codex**（浏览器 OAuth / 设备码 / API Key）、**Claude Code（支持 API）**（订阅 / Console 终端 / DeepSeek·Kimi·智谱 GLM·MiniMax·阿里百炼·火山方舟·硅基流动·自定义 Anthropic 网关）、**Antigravity (`agy`)**、Grok、Qoder 与 ZCode，全程无需切换外部客户端或手动敲终端命令；多开实例管理中也支持为 Claude 实例单独配置并一键测通 API（密钥仅写入原生 `settings.json` 且永不回显）。
- **支持 ZCode (Z.AI)**：新增 ZCode 原生接入，自动发现本机 `zcode` CLI 或 ZCode 桌面端内置运行时，支持只读同步历史会话、Z.AI OAuth 应用内登录、模型与思考强度切换、流式回复、权限/交互问答审批以及任务中断。
- **启动自动扫描接入本机可用 CLI（通用 ACP 底座）**：启动与「连接 AI 引擎 / CLI 版本」弹窗支持自动探测本机已安装的 **Gemini CLI、OpenCode、Qwen Code、Kimi Code、CodeBuddy、iFlow CLI、Cline、Goose、Kiro CLI、Auggie、GitHub Copilot、Mistral Vibe** 并零配置接入完整结构化对话、审批与全文检索（覆盖 `~/.bun/bin`、`~/.volta/bin`、`~/.cargo/bin` 等常见工具链目录）；也可通过数据目录下的 `custom-clis.json` 自定义或开关任意 ACP Agent，点击「重新扫描本机 CLI」即可热加载。
- **通用跨平台 Computer Use 技能（`remodeck-computer-use`）**：新增跨 macOS / Windows / Linux 桌面操作标准技能（基于无障碍树的 `agent-desktop`），支持在设置面板和 `remodeck skill` CLI 一键三端同步并检测/安装运行时。
- **SVG 测智实验室（SVG IQ Bench）与只读分享页**：支持同一题目同时对比多个模型/档位的动态 SVG 代码生成与实时指标，支持盲测揭晓、纯净舞台录屏、离线单文件 HTML 导出，以及一键生成可匿名实例名的在线只读分享页。
- **本地使用习惯统计与分析（`remodeck usage`）**：完全在本地脱敏记录功能使用频率与弹窗转化情况（不记录提示词、标题或本地路径），可在弹窗查看低频功能与一键生成 AI 精简建议，或使用 `remodeck usage` CLI 检索。
- **本地应用桌面直开与独立只读分享链接**：支持在本机环境一键拉起已安装的本地应用桌面窗口（远程/未授权环境自动拦截），并可为单个扩展生成可设为只读且可随时吊销的分享链接。

### 优化

- **全引擎 CLI 版本检测与自动更新**：版本管理现覆盖全部内置与自动接入引擎（**Codex、Claude Code、Antigravity (`agy`)、Grok、Qoder、ZCode** 及 **Gemini / OpenCode / Qwen / Cline / Auggie / Copilot** 等），能按真实安装来源（npm / Homebrew / CLI 原生自更新 / 桌面端内置）检查与升级版本，空闲时自动更新已托管工具，并在界面上区分独立 CLI 与 ZCode 桌面端内置运行时。
- **附件按钮支持上传任意文件**：点击输入框或手机语音条的附件按钮现可选择文档、PDF、压缩包、音视频等任意类型文件（不再局限于图片），非图片文件会自动保存到主机临时上传目录并展示为可预览、可移除的附件卡片（图片仍自动压缩作为视觉附件，浏览器无法解码的图片格式自动降级为文件上传）。
- **任务树按「工厂 → 项目 → 主任务 → 子任务」分组**：任务弹窗先按工厂、再按项目折叠展示，每组显示进行中/总数。不属于任何工厂的任务自动归到「独立工作区」（按工作目录命名项目）或「零散事务」。
- **固定的任务归属规则**：主任务按「手动指定 → 工作目录最长匹配 → 创建时记录的项目 → 关联会话所属项目 → 兜底分组」的顺序判定归属，同一件事每次都落在同一条父子链路下；子任务一律跟随主任务，不会被拆到别的项目。详情里会写明是按哪条规则判定的。
- **同名任务自动合并**：同一项目下再次提出同名（忽略大小写、标点和「请/帮我/继续」等口头语）的未完成任务时，不再新建重复任务，而是合并到原任务并记进时间线。
- **可手动固定归属项目**：在主任务详情里可以直接改归属项目，改完就固定；选回「自动（按规则）」交还规则判定。
- **派单按项目拆分**：一次派给多个项目的指令会按项目各建一个主任务；同一项目下的多条线路才归为一个主任务下的子任务。
- **执行统计升级**：新增模型速度与稳定性人话榜、多列排序、近期趋势图及最近轮次明细表，方便直观对比不同模型与思考强度的延迟和吐字表现。
- **每周自动记忆压缩与快照回滚**：共享记忆库支持每周自动清理过期临时事实与冗余历史，并在压缩前自动保存快照，可随时一键回滚恢复。
- **局域网自动切换、无状态 Relay v2 与 24 并发转发**：与主机同处一网时可一键切换至局域网直连（超时自动回退中继）；中继升级为无状态 HMAC Cookie 鉴权并支持扩展 24 并发转发，兼顾手机续航与稳定性。
- **跨标签页共享 SSE 与会话加载自动重试**：浏览器多标签页自动通过 Shared Lock + BroadcastChannel 共享一条实时连接并在主标签关闭后无缝接管；会话读取遇短暂网络波动会自动重试。
- **3D 园区与小精灵精简优化及 WebGL 恢复**：精简 3D 梦工厂与小精灵面板信息密度，并在 WebGL 上下文意外丢失后自动恢复画面。
- **目录预览、多选与可跳过多问题卡片**：本地文件预览现支持浏览文件夹目录结构，侧栏多选更顺手，同时多问题交互卡片支持跳过单个问题并稳妥提交答复。

### 修复

- **CLI 升级装到其他目录**：修复 macOS / Linux 上 CodeBuddy 等 npm 安装的 CLI 在多套 Node 环境共存时，升级命令执行成功但实际版本不变的问题；现在按当前 CLI 的安装目录定向升级。

## v0.2.7 (2026-11-27) — 小精灵全面升级：真 AI 个人助理、全屏对话与实时语音电话

一句话总结：小精灵不再只能按固定句式查进度——现在能像真人伙伴一样自由聊方案、懂全园产线和工单、一键展开全屏或切进类似豆包电话的全屏实时语音通话，一边聊一边直接帮你批准、续做和派单。

### 新增

- **树状任务与跨会话协同**：同一件事不再因为等不及另开会话而散落各处——支持父子树状任务结构、会话顶栏单行「任务条」（直达父子/兄弟会话）、消息上点击「设为规划」后可从任何关联会话一键跳回原规划消息、保持原会话运转同时「+ 关联新会话 / + 子任务」（草稿懒创建 + 同目录并发提醒）、把终端外部开的会话挂入任务，以及 append-only 过程时间线。
- **内置共享记忆与 `remodeck-memory` 三端技能**：开源版默认即启用内置共享记忆（`remodeck task` / `remodeck memory` / `remodeck skill`），支持自定义 Obsidian 记忆库目录与在设置页/安装向导一键同步技能到 Claude Code、Codex 与 Antigravity。
- **全屏 AI 助手态**：任意页面点击顶栏「小精灵」或浮窗右上角全屏按钮即可全屏展开（同时暂停后台 3D 渲染省电），支持自由问答、头脑风暴、Markdown 排版、实时切换模型，以及「先出确认卡、确认再执行」的安全操作流。
- **全屏实时语音电话（豆包电话模式）**：点「打语音电话」进入全屏呼吸光球通话界面，支持自动收听、单次往返语音回复、开口即打断防吞字、静音/键盘插话、后台最小化不断线，以及可随时切换的「免确认直发 / 写前先确认」开关。
- **浏览器粘贴/拖放任意文件直传**：聊天框粘贴或拖放 PDF、文档、代码等非图片文件时自动安全上传到本机并插入可点击的本地文件链接。

- **管家机器人新形象**：小精灵换成更大的管家机器人，脸上的屏幕会随状态变表情（巡视、思考、报喜、担心、聆听等），会在有动静的楼之间巡视，头顶气泡点一下就能直达。
- **直接问进度**：在小精灵面板里用大白话问「示例商城做到哪了」「它卡在哪」，它会边查边显示正在翻哪些会话、提交和任务卡，回答先说停在哪，再列出处，出处一点就打开对应会话或飞到对应楼。认不准是哪条产线时会给两个候选让你选，选过一次就记住。
- **建筑信号徽记与工单**：每栋楼标签旁会显示最要紧的一枚标记：`!` 等你拍板、`$` 收菜、施工牌 烂尾；只有阶段推测、没有实证时显示淡色虚线的「$准收菜」。点标记弹出工单卡，可以一键续做（发回原会话，不新开）、收菜、稍后提醒（明早 8 点）、搁置或标记完成。
- **开园巡园与回园补报**：每天第一次打开园区或离开两小时以上回来，小精灵会带你走一遍需要关注的楼，没事就只说一句判断，不打扰。
- **顶部行动角标**：HUD 新增「等你 / 收菜 / 烂尾」三个计数，点一下依次飞到对应的楼；Lv、准收菜、运转员工、超频爆气等原有玩法全部保留。
- **小精灵记忆**：设置里可以查看它记住的产线别名，并一键清空。
- **钉成工单，带验收标准**：在会话顶栏「更多」或提醒卡上点「钉成工单」，大模型会根据会话起草目标和 1–4 条可检查的验收标准（可随时改）。之后收菜要逐条对上验收标准才亮金，没对上的会写明「还差什么」；工单停了 3 天没动静会重新浮出提醒；从工单卡续做时自动带上目标和验收标准，并以 Goal 模式一直做到验收为止。对小精灵说「我的工单」可以看每张工单停在哪。
- **定时任务结果冒泡**：定时任务唤起失败会变成一张「!」待拍板卡，写明失败原因，点「重试」立即重跑；定时任务跑出的会话在卡片上标明来自哪个任务；在家目录里跑、不属于任何产线的定时任务结果也会在巡园时单独报一站。

### 优化

- **全端品牌统一为 RemoDeck**：网页端、中继页与 macOS / Windows / Linux 三端桌面壳统一展示 **RemoDeck**，安装与升级自动清理旧版快捷方式。
- **智能派单轻量规划与档位校准**：总控台智能派单默认先用轻量模型快速拆单并按可用通道自动回退，信息/指标采集类任务保持在轻量档位，避免误升重模型。
- **派工改为确认式**：说「派工…」时小精灵先复述「让谁在哪条产线做什么」，你点确认才真正派出；普通问题不会再被误当成派工。
- **收菜由大模型验收**：每个会话做完一轮，小精灵会请大模型（用你本机已登录的 Gemini / Codex / Claude）对照请求和回复判一次「交付了没、有没有实锤验证」，有实锤才亮金色「收菜」，卡片上写的就是那条实锤；只是嘴上说完成的不亮。凭阶段推测的仍只显示「准收菜」，没有可用模型时退回原来的规则。
- **连续对话能接上话**：追问「它呢」「然后呢」时，小精灵会把前几轮对话一起交给大模型理解指代，不再答非所问。原来的「车载模式」已并入免提：小精灵面板顶部现在有醒目的「免提」按钮，开启后自动收听、播报，开口就能打断。
- **问答默认由大模型整理**：问进度、问历史都由大模型依据出处整理成几行结论，每行带出处；模型不可用或回答没有出处时才退回模板。
- **开场一句有判断的话**：打开面板时先告诉你现在最该看哪条产线，并给一个建议动作；快捷词会随选中的楼变化。
- **手机端更清爽**：顶部 HUD 收成一行，画质、透视、盘点等收进「⋯」；小精灵改为底部抽屉，派工输入并入抽屉。

### 修复

- **后台盘点不再冒出临时会话**：自动盘点和规划用的内部会话不再出现在会话列表、搜索和完工提醒里，也不计入运转数。

## v0.2.6 (2026-11-25) — 全局搜索、人工验证面板、Codex 兼容模式与会话体验打磨

一句话总结：新增跨会话的全局搜索和「需要你亲自确认」的人工验证面板，补上被官方客户端限制的 Codex 账号兼容模式，同时修好一批会话历史、额度显示和粘贴体验问题。

### 新增

- **全局搜索会话内容**：可以在所有 Codex / Claude / Antigravity 会话里按关键词搜内容，命中结果带上下文片段，点一下直接跳到对应会话。
- **人工验证面板**：自动化流程遇到验证码、扫码等必须你本人完成的步骤时，会弹出一个验证面板（macOS 还有悬浮小窗），你处理完提交即可继续，其他项目也可以通过通用接口接入。
- **新建会话可选目录**：新建会话时可以直接打开系统的文件夹选择器挑工作目录，支持 macOS、Windows 和 Linux。
- **Codex 兼容模式**：遇到「仅限官方客户端」的账号限制时，系统会提示并允许切换到兼容模式继续使用，随时可切回默认模式。
- **会话标题自动规整**：标题统一为「对象｜主旨」格式，锁定后不会再被上游飘移的标题覆盖；分叉会话继承干净的标题。

### 优化

- **额度显示更准**：Claude 的 5 小时和每周额度窗口按真实数据显示，过期的旧数据不再冒充「充足」；刷新失败时保留上一次的显示。
- **AI 休眠状态看得懂**：Codex 在等待 / 休眠时，活动面板会显示正在休眠，结束后自动清理残留提示。
- **长内容预览更稳**：大文件预览、Markdown 裸链接识别（遇到中文标点和加粗符号会正确截断）和含空格路径的识别都更可靠。
- **3D 梦工厂与项目看板**：补充交互和样式细节，项目看板信息更清晰。
- **Antigravity 历史更完整**：补全历史里的提问卡片、报错步骤和重试状态。

### 修复

- **分叉会话历史不再越刷越多**：反复刷新后历史轮次不会重复膨胀，新增一轮时只增加一轮。
- **阅读位置不再跳回开头**：在长会话里停留或加载更早历史时，不会突然跳回第一轮，折叠状态也不会串到别的轮次。
- **粘贴图片更干净**：从飞书、访达等复制图片时，自动去掉附带的本地路径或文件名，但保留你写的正文和普通链接。
- **忙碌时发出的消息不丢**：Codex 正在处理时遇到的忙碌错误，文字和图片会留在队列里，等空闲后自动发送。

## v0.2.5 (2026-11-24) — 车载语音：整句不丢、项目名听得准、找不到会反问

一句话总结：针对开车时用语音的场景，修好了「话说一半就被截断」「项目名总听错」「回复太长」这几个最影响使用的问题。

### 新增

- **说完有提示音**：语音通话和精灵助手听到你说完一句话时会「嘀」一声，不用看屏幕也知道已经收到。
- **找不到项目会反问**：说的项目没对上时，不再报一串技术错误，而是直接问你「是交给 A 还是 B？」，你只要说项目名就能接着办。

### 优化

- **整句话不再被拆开**：中途停顿 1.6 秒以内都算同一句话，开车时想一想再说也不会被截成两半。
- **项目名识别更准**：语音识别会优先用更准的 Whisper turbo 模型，并自动带上你的项目名和常用词作为提示，自定义项目名不容易再听错。
- **声音更清楚**：放宽了录音滤波范围，「是、试、思」这类字更容易识别对。
- **回复更短**：语音回复先说结论，控制在一两句话以内，开车时不用听长篇大论。

### 修复

- **AI 忙的时候说的话不会丢**：之前在 AI 处理或播报时连续说几句，多出来的会被直接丢掉；现在会把它们拼成一句完整地发过去。
- **精灵助手打断不丢字**：在精灵播报时开口打断，开头几个字也会保留下来。

## v0.2.4 (2026-11-21) — 3D 梦工厂升级、局域网快捷切换与匿名使用统计

一句话总结：升级 3D 梦工厂总览与精灵助手交互，新增局域网访问一键切换、文件/图片预览定位增强，以及可随时关闭的轻量匿名启动统计。

### 新增

- **局域网快捷切换与连接引导**：支持快速查看并切换本机局域网访问地址，方便同网络下手机/平板直接连接。
- **匿名启动与日活统计（支持关闭）**：启动后发送脱敏实例哈希与版本/平台摘要，用于统计真实装机量与日活；可通过 `AGENT_CONTROL_DISABLE_TELEMETRY=1` 或 `DO_NOT_TRACK=1` 关闭。

### 优化

- **3D 梦工厂与精灵助手体验升级**：丰富工作台 3D 场景交互、任务总览联动与精灵状态反馈。
- **AGY 自动压缩阈值扩展**：支持将 Antigravity 发送前自动压缩上下文的阈值调高至 900K token。
- **消息预览与图片查看优化**：改进 Markdown 本地文件链接预览与图片压缩展示策略，提升长内容阅读体验。

### 修复

- **隐藏 Windows 后台子进程弹窗**：修复工作台总览、配额刷新与账号探测等后台调用 `git`、`sqlite3`、`codex` 及语音工作进程时在 Windows 上偶发弹出空白控制台窗口的问题。

## v0.2.3 (2026-11-19) — 图表直出、会话解归档与更直观的执行统计

一句话总结：支持直接在对话中渲染 Mermaid 流程图、一键解除已归档 Codex 会话、用人话展示各模型真实响应速度，并上线面向用户的版本更新说明。

### 新增

- **AGY 发送前自动压缩上下文**：Antigravity 会话的上下文比上次压缩多出约 6 万 token（可在设置里调整阈值或关闭）时，发消息前会先自动压缩、再接着发送，你的消息不会丢失，也不用排队等待，能明显节省每周额度。
- **Mermaid 流程图直接渲染**：对话中的流程图、时序图与状态图会自动渲染为清晰矢量图表，支持全屏放大查看与切换原始代码。
- **已归档会话一键解除归档**：遇到已归档的 Codex 会话时，可直接在输入框上方或报错栏一键解除归档并继续发送，不必切回原生终端操作。
- **定时任务自动解归档兜底**：托管定时任务遇到目标会话已归档时会自动尝试解除归档；若仍无法续跑则自动新建会话执行，减少凌晨巡检断跑。
- **专属版本更新说明**：检查更新时优先展示普通用户能看懂的新增、优化与修复要点，原始技术提交按需展开查看。

### 优化

- **人话版执行统计**：首页统计卡片直接列出开口最快、吐字速度（tokens/s）、完事最快和最常用主力模型，告别晦涩百分比数字。
- **模型标签完整显示**：修复 Neon、3.8 Flash、GPT-6.2-ASTRA 等模型名称及自定义账号别名在徽章中显示被截断的问题。
- **3D 梦工厂与多端桌面支持**：支持自然语言调整梦工厂布局、桌面壳默认跟随系统深浅色外观，并完善 Windows / Linux 桌面安装与自更新体验。
- **日间模式与跨设备布局**：完善浅色主题视觉对比度、手机端长按菜单以及分叉会话与超长历史记录的加载流畅度。

### 修复

- **吐字速度统计校准**：修复旧版统计缓存导致一直显示「暂无速率」的问题，并过滤历史消息回放引起的异常超高速度。
- **多会话 `/goal` 状态隔离**：修复切换不同会话时输入框中的目标续跑状态相互串线的问题。

## v0.2.2 (2026-11-16) — 语音通话模型升级与稳定性优化

一句话总结：优化语音通话轻量模型响应速度与长对话加载性能，并增加更新弹窗内「重启服务」快捷按钮。

### 新增

- **更新弹窗快速重启服务**：支持在界面内直接触发后台托管服务平滑重启，并直观展示错误排查提示。
- **多引擎续聊与 Qoder 接入**：支持更换 Agent 接续当前对话，可选模型与思考强度；新增 Qoder CLI 适配器支持。

### 优化

- **语音通话更轻快**：语音通话轻量模型升级至 Sonnet / GPT-6.1 Terra 低思考模式，缩短一来一回等待时间。
- **大历史会话性能优化**：显著提升超长会话加载与分页浏览时的流畅度。

### 修复

- **Windows 安装与重启稳定性**：修复自更新时误杀重启脚本进程，以及用户名或安装路径含空格/中文时的启动兼容问题。

## v0.2.0 (2026-11-16) — 自动更新面板与多智能体统一监控

一句话总结：上线跨端一键检查更新、闲时自动重启及桌面外壳联动更新能力，全面升级四家智能体监控看板。

### 新增

- **一键检查与闲时自动更新**：支持 Web 端和手机端检查仓库新版本，在本地无未提交改动且无执行中对话时自动拉取并平滑重启。
- **桌面外壳联动跟踪**：自动检测本机桌面 App 版本与构建指纹，服务端更新后可按需同步重建桌面外壳。

### 优化

- **多智能体监控与多账号别名**：完善 Codex、Claude Code、Antigravity 与 Grok 的运行状态总览、排队展示与多账号自动别名识别。

## v0.1.0 (2026-11-16) — 首个正式版本发布

一句话总结：带来统一的多智能体本地控制台、扫码公网中继与原生桌面壳基础能力。

### 新增

- **多智能体统一管理**：统一收口 Codex、Claude Code 与 Antigravity 会话，支持实时流式查看、打断、排队与远程续聊。
- **扫码远程访问与桌面壳**：集成免费隧道扫码配对、自托管中继与 macOS 原生桌面壳入口。
