# Cantor 鸿蒙推送与升级

从 1.2.0 起，只需安装一个名为 Cantor 的应用。华为推送、电脑线路、文件分享和 Dot 对话共用同一个入口。Windows 主机需要在线并能访问华为。手机需要能访问华为服务和已配对的 Cantor 线路。

## 从两个应用升级

1. 保留旧主应用 `com.agentremote.harmony`，先保存未发草稿。使用下方步骤把完整的 Cantor 覆盖安装到原推送版 `com.agentremote.cantor`。这会延续推送版的沙箱，两个包名的本地数据相互独立。
2. 核对「连接线路」里的电脑。缺少线路时用电脑的配对二维码重新添加。打开 Dot 核对绑定，必要时重新配对。原浏览器的私钥不应导出或复制。需要跨重启恢复时，在配对时选择「在这台手机保持配对 24 小时」，并保持原电脑标签页和连接有效。仅此会话的配对可能在应用被关闭后失效。
3. 核实新应用连接到正确电脑，能进入 Dot，能收到并打开系统通知。确认旧应用没有待处理的本地内容后，再用鸿蒙的保留数据卸载方式移除旧应用。安装脚本不会自动卸载任何应用。保留数据只用于同包名的恢复。
4. 后续更新使用 `harmony-app/build-and-install.ps1`。不要再次安装 1.1.1 或更早的独立推送版。旧主应用的签名配置不可用于本版。

## 接入与保管

以下命令均在仓库根目录运行。使用当前 Windows 用户、Node.js 24、已配置签名的 DevEco Studio 和经授权的单台调试手机。不要把服务凭证、密钥、设备登记数据或配对码放进聊天、日志或仓库。

1. 按[华为推送接入指南](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-guides/push-config-setting/)为 `com.agentremote.cantor` 注册 HarmonyOS 应用、开通推送，申请与当前设备和签名证书相符的调试 Profile。续签时保持原应用标识和密钥，重新签发匹配的证书和 Profile，跳过已完成的服务账号导入。
2. 为目标项目创建允许发送推送的最小范围服务账号，使用[服务账号 JWT 鉴权](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/push-jwt-token/)。下列导入命令验证项目及签名，使用 Windows 当前用户的 DPAPI 加密保存并复核，随后移除该份明文下载文件。已有凭证不会被覆盖。导入前请确认所选文件和项目正确。

```powershell
node pc-server/scripts/huawei-push.mjs import-service "<本地服务账号文件路径>" "<项目ID>" --remove-plaintext-after-check
node pc-server/scripts/build-push-hap.mjs "<调试 Profile 的 .p7b 路径>" "<匹配的 .cer 路径>"
powershell -ExecutionPolicy Bypass -File .\harmony-app\build-and-install.ps1 -InstallOnly
```

3. 构建脚本会校验调试签名，并将验证过的配置路径写入本机 DevEco 的 `.sign` 目录。首次打开 Cantor，在欢迎页或「连接线路」点「检查通知」并在系统内允许通知。安装包只含接收端的加密公钥。手机将注册信息加密后保存在应用沙箱中。用 USB 进行一次登记。相同手机的已有登记会被验证并保留。

```powershell
node pc-server/scripts/huawei-push.mjs enroll
node pc-server/scripts/huawei-push.mjs status
node pc-server/scripts/huawei-push.mjs test
```

4. 上面的 test 只发送一条标明测试的消息。分别核对华为受理、应用关闭时通知中心出现、点击后打开 Dot、聊天连接就绪。检查锁屏显示或横幅时，需单独观察。可使用以下命令启停正式推送。Cantor 的手机通知开关和对应来源也要打开。

```powershell
node pc-server/scripts/huawei-push.mjs enable
node pc-server/scripts/huawei-push.mjs disable
```

日常运行不需要 USB。更换设备、卸载重装或华为登记信息变更时，请核实并重新登记。发现不同设备时程序会停止覆盖，旧登记应由机主核实后再处理。请留意调试证书和 Profile 的有效期。调试版本不等于应用市场正式发布版本。

## 哪些提醒走云推送

- Dot 在电脑上将事项判断为需要提醒时，本地技能直接尝试发送。主服务也会处理新到期的延后提醒。二者通过同一条记录及版本号去重。云端只收到通用通知文字、随机提醒编号和必要的设备寻址数据。点开通知后由已配对的 Cantor 获取摘要。
- 日常消息不用测试标志。正式推送默认使用华为普通类别，受频控和通知渠道限制。收到服务端成功回执不保证显示横幅。断网、服务超时或频控时仍可在「置顶关注」中查看记录。为减少重复发送，不对结果不明的请求无限重试。
- 工作事项分类默认为关闭。在控制台核实该应用的“工作事项提醒”审批通过并生效后，机主方可运行 `node pc-server/scripts/huawei-push.mjs work-approved --verified-in-console`。可用 `work-off` 关闭。申请提交或收到未核实的通知均不算获批。
- 在「置顶关注」内展开指定记录的「指定日程或会议变更提醒」，输入具体名称。匹配范围限定在同一来源和同一置顶会话，最长保留至原记录创建后七天。已核实变更、机主授权和分类审批必须同时满足，才发送工作事项提醒。未指定、取消、过期、其他会话、一般消息和单纯延后均不使用工作事项分类。
- [通知自分类说明](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/push-apply-right/)和[鸿蒙通知渠道](https://developer.huawei.com/consumer/cn/doc/harmonyos-Guides/notification-slot/)说明了默认提醒方式及频率限制。不要借用其他类别或测试标志提高日常配额。
