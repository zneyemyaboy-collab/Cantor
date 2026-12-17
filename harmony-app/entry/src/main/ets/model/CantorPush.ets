import { common } from '@kit.AbilityKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { fileIo } from '@kit.CoreFileKit';
import { pushService } from '@kit.PushKit';
import { notificationManager } from '@kit.NotificationKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

// The signing helper supplies a public encryption key to the registered build
// only. The app never puts the registration token into JS, URLs or diagnostics.
export class CantorPush {
  private started: boolean = false;
  private receiver: string = '';
  private inflight: boolean = false;
  private lastAttempt: number = 0;

  supported(ctx: common.UIAbilityContext): boolean {
    if (this.receiver) return true;
    try {
      const resource = ctx.resourceManager.getRawFileContentSync('cantor-push.pub');
      const reader = util.TextDecoder.create('utf-8');
      this.receiver = reader.decodeToString(resource).trim();
      return this.receiver.length > 0;
    } catch {
      return false;
    }
  }

  async start(ctx: common.UIAbilityContext, ask: boolean): Promise<string> {
    if (!this.supported(ctx)) return '';
    if (this.inflight) return '正在向华为注册…';
    this.inflight = true;
    try {
      if (!notificationManager.isNotificationEnabledSync()) {
        if (!ask) return '需允许 Cantor 发送通知';
        await notificationManager.requestEnableNotification(ctx);
        if (!notificationManager.isNotificationEnabledSync()) return '请在系统中允许通知';
      }
      if (this.started && !ask) return '华为推送已注册';
      if (this.started && Date.now() - this.lastAttempt < 30000) return '华为推送已注册';
      if (Date.now() - this.lastAttempt < 30000) return '请在 30 秒后重试';
      this.lastAttempt = Date.now();
      const token = await pushService.getToken();
      if (!token) return '暂未收到华为注册结果';
      const base64 = new util.Base64Helper();
      const pub = base64.decodeSync(this.receiver);
      const pair = await cryptoFramework.createAsyKeyGenerator('RSA2048').convertKey({data:pub}, null);
      const data = new util.TextEncoder().encodeInto(token);
      const parts: string[] = [];
      // 2048-bit RSA-OAEP with SHA-256 accepts at most 190 bytes per operation.
      for (let i = 0; i < data.length; i += 180) {
        const cipher = cryptoFramework.createCipher('RSA2048|PKCS1_OAEP|SHA256|MGF1_SHA256');
        await cipher.init(cryptoFramework.CryptoMode.ENCRYPT_MODE, pair.pubKey, null);
        const encrypted = await cipher.doFinal({data:data.slice(i,i+180)});
        parts.push(base64.encodeToStringSync(encrypted.data));
      }
      data.fill(0);
      const filePath = ctx.filesDir + '/cantor-push.sealed';
      const file = fileIo.openSync(filePath + '.tmp',
        fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
      try {
        const payload = JSON.stringify(parts);
        if (fileIo.writeSync(file.fd, payload) !== payload.length) return '未能完成本机登记';
      } finally {
        fileIo.closeSync(file);
      }
      fileIo.renameSync(filePath + '.tmp', filePath);
      this.started = true;
      hilog.info(0x0000, 'CantorPush', 'registration ready');
      return '华为推送已注册';
    } catch (error) {
      const err = error as BusinessError;
      hilog.warn(0x0000, 'CantorPush', 'registration failed %{public}d', err.code);
      return '注册未完成，错误码 ' + String(err.code ?? 0);
    } finally {
      this.inflight = false;
    }
  }
}
