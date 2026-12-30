import { common, wantAgent, WantAgent } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo, picker, fileUri } from '@kit.CoreFileKit';
import { camera, cameraPicker } from '@kit.CameraKit';
import { notificationManager } from '@kit.NotificationKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { scanBarcode, scanCore } from '@kit.ScanKit';
import { ConnectionProfile, ConnectionStore, matchesProfile, profileBase } from '../model/ConnectionStore';
import { Downloads } from '../model/Downloads';
import { CantorPush } from '../model/CantorPush';
import { LinePalette, lineDescription, lineTitle } from '../model/LinePalette';
import { findHealthyAlternate, lineKind, navigationUrl, probeLine } from '../model/LineHealth';

const WEB_LOG_DOMAIN = 0x0000;
const WEB_LOG_TAG = 'AgentRemoteWeb';
const NOTICE_LOG_TAG = 'CantorNotice';

interface LegacyDownload {
  name: string;
  generation: number;
}

interface NativeNoticePayload {
  id?: string;
  kind?: string;
  via?: string;
  severity?: string;
  title?: string;
  body?: string;
  threadId?: string;
  sound?: boolean;
  vibrate?: boolean;
}

class HarmonyBridgeProxy {
  private onScan: () => void;
  private onLines: () => void;
  private onReload: () => void;
  private onLabel: () => string;
  private onTheme: (isDark: boolean, colors: string) => void;
  private onFileBlock: (id: string, action: string, offset: number, value: string) => boolean;
  private onDownload: (url: string, fileName: string) => void;
  private onRequestNotifyPerm: () => void;
  private onGetNotifyPerm: () => string;
  private onShowNotify: (payloadJson: string) => boolean;
  private onConsumeShare: () => string;
  private onReadShareChunk: (token: string, offset: number, length: number) => string;
  private onReleaseShareFiles: (tokensJson: string) => void;

  constructor(
    onScan: () => void,
    onLines: () => void,
    onReload: () => void,
    onLabel: () => string,
    onTheme: (isDark: boolean, colors: string) => void,
    onFileBlock: (id: string, action: string, offset: number, value: string) => boolean,
    onDownload: (url: string, fileName: string) => void,
    onRequestNotifyPerm: () => void,
    onGetNotifyPerm: () => string,
    onShowNotify: (payloadJson: string) => boolean,
    onConsumeShare: () => string,
    onReadShareChunk: (token: string, offset: number, length: number) => string,
    onReleaseShareFiles: (tokensJson: string) => void
  ) {
    this.onScan = onScan;
    this.onLines = onLines;
    this.onReload = onReload;
    this.onLabel = onLabel;
    this.onTheme = onTheme;
    this.onDownload = onDownload;
    this.onFileBlock = onFileBlock;
    this.onRequestNotifyPerm = onRequestNotifyPerm;
    this.onGetNotifyPerm = onGetNotifyPerm;
    this.onShowNotify = onShowNotify;
    this.onConsumeShare = onConsumeShare;
    this.onReadShareChunk = onReadShareChunk;
    this.onReleaseShareFiles = onReleaseShareFiles;
  }

  openScanner(): void {
    this.onScan();
  }

  openLineManager(): void {
    this.onLines();
  }

  reloadPage(): void {
    this.onReload();
  }

  supportsCameraCapture(): boolean {
    return true;
  }

  getActiveLabel(): string {
    return this.onLabel();
  }

  syncTheme(isDark: boolean): void {
    this.onTheme(isDark, '');
  }

  syncPalette(isDark: boolean, colors: string): void {
    this.onTheme(isDark, colors);
  }

  saveFileBlock(id: string, action: string, offset: number, value: string): boolean {
    return this.onFileBlock(id, action, offset, value);
  }

  downloadFile(url: string, fileName: string): void {
    this.onDownload(url, fileName);
  }

  requestNotificationPermission(): void {
    this.onRequestNotifyPerm();
  }

  getNotificationPermission(): string {
    return this.onGetNotifyPerm();
  }

  showNotification(payloadJson: string): boolean {
    return this.onShowNotify(payloadJson);
  }

  recordNoticeStage(stage: string): void {
    // Never write message text, conversation identifiers or URLs to the log.
    if (['ready0','ready1','ready2','online','down','rxDot','rxLegacy','rxTest','rxApproval','rxOther'].includes(stage)) {
      hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'web %{public}s', stage);
    }
  }

  consumePendingShare(): string {
    return this.onConsumeShare();
  }

  readSharedFileChunk(token: string, offset: number, length: number): string {
    return this.onReadShareChunk(token, offset, length);
  }

  releaseSharedFiles(tokensJson: string): void {
    this.onReleaseShareFiles(tokensJson);
  }
}

@Entry
@Component
struct Index {
  @StorageProp('topRectHeight') topRectHeight: number = 36;
  @StorageProp('bottomRectHeight') bottomRectHeight: number = 24;
  @StorageLink('pendingPairUrl') @Watch('onPendingPairUrlChanged') pendingPairUrl: string = '';
  @StorageLink('pendingThreadId') @Watch('onPendingThreadIdChanged') pendingThreadId: string = '';
  @StorageLink('pendingSharePayload') @Watch('onPendingSharePayloadChanged') pendingSharePayload: string = '';
  private base64Helper: util.Base64Helper = new util.Base64Helper();

  private store: ConnectionStore = new ConnectionStore();
  private push: CantorPush = new CantorPush();
  private checkingPush: boolean = false;
  @State pushStatus: string = '';
  private webController: webview.WebviewController = new webview.WebviewController();
  private downloadDelegate: webview.WebDownloadDelegate = new webview.WebDownloadDelegate();
  private downloads: Downloads = new Downloads();
  private legacyDownloads: Map<string, LegacyDownload> = new Map<string, LegacyDownload>();
  private exportId: string = '';
  private exportSize: number = 0;
  private exportName: string = '';
  private exportTimer: number = -1;
  private photoPending: boolean = false;
  private pickerPending: boolean = false;
  private downloadPickerQueue: Promise<void> = Promise.resolve();
  private pageGeneration: number = 0;
  private noticeGeneration: number = 0;
  private noticeRetry: number = -1;
  private nextNotificationId: number = 1000 + (Date.now() % 1000000000);
  private webAttached: boolean = false;
  private linePageVisible: boolean = false;
  private lineCheckTimer: number = -1;
  private lineCheckEpoch: number = 0;
  private lineFailures: number = 0;
  private lineNavigationFailed: boolean = false;
  private lineRecoveryDelayMs: number = 1000;
  private navigationTimer: number = -1;
  private navigationEpoch: number = 0;
  private navigationFailures: number = 0;
  private pageLoaded: boolean = false;
  private switchingLine: boolean = false;
  private heldForDraft: boolean = false;
  private pendingLoadUrl: string = '';
  private restoreSessionOnAttach: boolean = false;
  private triedAutoReauthProfileId: string = '';
  private lastBackPressAt: number = 0;
  private lastTopSafeTapAt: number = 0;
  private splashMinDone: boolean = false;
  private splashPageReady: boolean = false;
  private splashDismissed: boolean = false;
  private splashVideoStarted: boolean = false;
  private splashVideoFinished: boolean = false;
  private splashCoverTimer: number = -1;
  private splashStartWatchdog: number = -1;
  private splashFallbackTimer: number = -1;
  private splashDetachTimer: number = -1;
  private splashVideoController: VideoController = new VideoController();
  private fullScreenExitHandler: FullScreenExitHandler | null = null;

  @State profiles: ConnectionProfile[] = [];
  @State activeProfile: ConnectionProfile | null = null;
  @State lineLatencyMs: number = -1;
  @State initialWebUrl: string = '';
  @State currentPageUrl: string = '';
  @State loadProgress: number = 0;
  @State isLoading: boolean = false;
  @State loadErrorMessage: string = '';
  @State showManagerSheet: boolean = false;
  @State manualUrlInput: string = '';
  @State isDarkTheme: boolean = false;
  @State palette: LinePalette = new LinePalette(false);
  @State showSplash: boolean = true;
  @State splashOpacity: number = 1;
  @State splashScale: number = 1;
  @State splashCoverOpacity: number = 1;
  @State splashEndPosterOpacity: number = 0;
  @State splashShowVideo: boolean = true;

  private nativeBridge: HarmonyBridgeProxy = new HarmonyBridgeProxy(
    () => { this.startQrScan(); },
    () => { this.showManagerSheet = true; },
    () => { this.reloadCurrent(); },
    () => {
      const profile = this.activeProfile;
      if (profile === null) {
        return '';
      }
      const latency = this.lineLatencyMs >= 0 ? ' · ' + this.lineLatencyMs.toString() + ' ms' : '';
      return lineKind(profile) + latency;
    },
    (isDark: boolean, colors: string) => {
      this.palette = new LinePalette(isDark, colors);
      this.applySystemTheme(isDark);
    },
    (id: string, action: string, offset: number, value: string) => {
      return this.handleFileBlock(id, action, offset, value);
    },
    (url: string, fileName: string) => { this.startMediaDownload(url, fileName); },
    () => { this.requestNotificationEnable(); },
    () => { return this.getNotificationPermissionState(); },
    (payloadJson: string) => { return this.publishNativeNotification(payloadJson); },
    () => { return this.consumePendingSharePayload(); },
    (token: string, offset: number, length: number) => { return this.readStagedSharedFileChunk(token, offset, length); },
    (tokensJson: string) => { this.releaseStagedSharedFiles(tokensJson); }
  );

  // Keep the original in an app-only cache. ArkWeb may still be reading
  // the returned URI after the file selection callback has completed.
  private async capturePhoto(generation: number): Promise<string[]> {
    if (this.photoPending || this.isLoading || this.activeProfile === null ||
      !matchesProfile(this.activeProfile, this.currentPageUrl)) return [];
    this.photoPending = true;
    let path = '';
    let keep = false;
    try {
      const context = this.getAbilityContext();
      const folder = context.cacheDir + '/cantor-camera';
      if (!fileIo.accessSync(folder)) fileIo.mkdirSync(folder);
      path = folder + '/photo-' + util.generateRandomUUID(true) + '.jpg';
      const file = fileIo.openSync(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE);
      fileIo.closeSync(file);
      const uri = fileUri.getUriFromPath(path);
      const profile: cameraPicker.PickerProfile = {
        cameraPosition: camera.CameraPosition.CAMERA_POSITION_BACK,
        saveUri: uri
      };
      const result = await cameraPicker.pick(context, [cameraPicker.PickerMediaType.PHOTO], profile);
      if (generation !== this.pageGeneration || result.resultCode !== 0) return [];
      if (result.mediaType !== cameraPicker.PickerMediaType.PHOTO || fileIo.statSync(path).size <= 0) {
        this.showTip('没有读到照片，请重新拍摄');
        return [];
      }
      keep = true;
      return [uri];
    } catch (_) {
      if (generation === this.pageGeneration) this.showTip('无法打开相机，请重试或从照片中选择');
      return [];
    } finally {
      this.photoPending = false;
      if (path && !keep) {
        try { fileIo.unlinkSync(path); } catch (_) {}
      }
    }
  }

  private clearExpiredPhotos(): void {
    const dir = this.getAbilityContext().cacheDir + '/cantor-camera';
    fileIo.listFile(dir).then((names: string[]) => {
      for (const name of names) {
        if (!/^photo-[a-f0-9-]+\.jpg$/i.test(name)) continue;
        const path = dir + '/' + name;
        try {
          if (fileIo.statSync(path).mtime < Date.now() / 1000 - 86400) fileIo.unlinkSync(path);
        } catch (_) {}
      }
    }).catch(() => {});
  }

  private getAbilityContext(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }

  private showTip(msg: string): void {
    try {
      this.getUIContext().getPromptAction().showToast({ message: msg });
    } catch {
      // Ignore toast errors when UI context is detaching.
    }
  }

  private applySystemTheme(isDark: boolean, force: boolean = false): void {
    this.isDarkTheme = isDark;
    if (this.showSplash && !force) {
      return;
    }
    const bgHex = this.palette.bg;
    const contentHex = this.palette.text;
    try {
      const win = AppStorage.get<window.Window>('mainWindowRef');
      if (win) {
        const props: window.SystemBarProperties = {
          statusBarColor: bgHex,
          statusBarContentColor: contentHex,
          navigationBarColor: bgHex,
          navigationBarContentColor: contentHex
        };
        win.setWindowSystemBarProperties(props).catch(() => {});
      }
    } catch {
      // Ignore system bar update failures.
    }
  }

  onPendingPairUrlChanged(): void {
    const incoming = this.pendingPairUrl.trim();
    if (incoming.length > 0) {
      this.pendingPairUrl = '';
      this.handleNewEndpoint(incoming);
    }
  }

  onPendingThreadIdChanged(): void {
    this.deliverPendingThreadToWeb();
  }

  onPendingSharePayloadChanged(): void {
    this.notifyWebPendingShare();
  }

  private notifyWebPendingShare(): void {
    if (this.pendingSharePayload.trim().length === 0 || !this.webAttached || this.currentPageUrl === '' || this.currentPageUrl === 'about:blank') {
      return;
    }
    const script = 'window.LoomaImportPendingShare && window.LoomaImportPendingShare();';
    try {
      this.webController.runJavaScript(script).catch(() => {});
    } catch {
      // Ignore JS bridge errors while WebView navigates.
    }
  }

  private isValidShareToken(token: string): boolean {
    return /^sh_[0-9_]{6,48}$/.test(token);
  }

  private consumePendingSharePayload(): string {
    if (this.isLoading || this.activeProfile === null || !matchesProfile(this.activeProfile, this.currentPageUrl)) {
      return '';
    }
    const raw = this.pendingSharePayload.trim();
    if (raw.length === 0) {
      return '';
    }
    this.pendingSharePayload = '';
    return raw;
  }

  private readStagedSharedFileChunk(token: string, offset: number, length: number): string {
    const cleanToken = (token || '').trim();
    if (!this.isValidShareToken(cleanToken)) {
      return '';
    }
    if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length)) {
      return '';
    }
    const safeOffset = Math.floor(offset);
    const safeLen = Math.max(0, Math.min(1024 * 1024, Math.floor(length)));
    if (safeLen <= 0) {
      return '';
    }
    const ctx = this.getAbilityContext();
    const targetPath = `${ctx.filesDir}/shared_inbox/${cleanToken}.bin`;
    let file: fileIo.File | null = null;
    try {
      file = fileIo.openSync(targetPath, fileIo.OpenMode.READ_ONLY);
      const buf = new ArrayBuffer(safeLen);
      const readLen = fileIo.readSync(file.fd, buf, { offset: safeOffset, length: safeLen });
      if (readLen <= 0) {
        return '';
      }
      const view = new Uint8Array(buf, 0, readLen);
      return this.base64Helper.encodeToStringSync(view);
    } catch {
      return '';
    } finally {
      if (file !== null) {
        try { fileIo.closeSync(file); } catch {}
      }
    }
  }

  private releaseStagedSharedFiles(tokensJson: string): void {
    try {
      const parsed = JSON.parse(tokensJson) as string[];
      if (!Array.isArray(parsed)) {
        return;
      }
      const ctx = this.getAbilityContext();
      for (let i = 0; i < parsed.length; i++) {
        const tk = typeof parsed[i] === 'string' ? parsed[i].trim() : '';
        if (!this.isValidShareToken(tk)) {
          continue;
        }
        try {
          fileIo.unlinkSync(`${ctx.filesDir}/shared_inbox/${tk}.bin`);
        } catch {
          // Ignore missing staged file.
        }
      }
    } catch {
      // Ignore malformed JSON.
    }
  }

  private deliverPendingThreadToWeb(attempt: number = 0): void {
    if (this.noticeRetry !== -1) {
      clearTimeout(this.noticeRetry);
      this.noticeRetry = -1;
    }
    const nonce = ++this.noticeGeneration;
    const tid = this.pendingThreadId.trim();
    if (tid.length === 0 || !this.webAttached || !this.pageLoaded || !this.activeProfile ||
        this.currentPageUrl.split(/[?#]/)[0] !== profileBase(this.activeProfile) + '/m') {
      return;
    }
    // A cold-start Want can arrive before the mobile module registers its
    // handlers. Wait for the matching shell, without polling any chat data.
    const generation = this.pageGeneration;
    const retry = (): void => {
      if (nonce !== this.noticeGeneration || generation !== this.pageGeneration ||
          tid !== this.pendingThreadId || attempt >= 30) return;
      this.noticeRetry = setTimeout(() => {
        this.noticeRetry = -1;
        this.deliverPendingThreadToWeb(attempt + 1);
      }, 350);
    };
    const script = "typeof window.LoomaOpenThread === 'function' ? " +
      "(window.LoomaOpenThread(" + JSON.stringify(tid) + ") === false ? 0 : 1) : 0";
    try {
      this.webController.runJavaScript(script).then((result: string) => {
        if (nonce !== this.noticeGeneration || generation !== this.pageGeneration || tid !== this.pendingThreadId) return;
        if (result === '1') {
          if (tid.startsWith('cantor-dot')) hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'Dot route delivered');
          this.pendingThreadId = '';
        } else {
          retry();
        }
      }).catch(() => { retry(); });
    } catch {
      retry();
    }
  }

  private notifyWebNotificationPermission(status: string): void {
    if (!this.webAttached) {
      return;
    }
    const script = `window.LoomaNotificationPermissionChanged && window.LoomaNotificationPermissionChanged(${JSON.stringify(status)});`;
    try {
      this.webController.runJavaScript(script).catch(() => {});
    } catch {
      // Ignore JS bridge errors.
    }
  }

  private getNotificationPermissionState(): string {
    try {
      return notificationManager.isNotificationEnabledSync() ? 'granted' : 'prompt';
    } catch {
      return 'prompt';
    }
  }

  private refreshPush(ask: boolean = false): void {
    if (this.checkingPush) return;
    const ctx = this.getAbilityContext();
    if (!this.push.supported(ctx)) return;
    this.checkingPush = true;
    if (ask) this.pushStatus = '正在检查华为推送…';
    this.push.start(ctx, ask).then((status: string) => {
      this.pushStatus = status;
      if (ask) this.notifyWebNotificationPermission(this.getNotificationPermissionState());
    }).catch(() => {
      this.pushStatus = '华为推送暂时不可用';
    }).finally(() => {
      this.checkingPush = false;
    });
  }

  private requestNotificationEnable(): void {
    try {
      const ctx = this.getAbilityContext();
      notificationManager.isNotificationEnabled().then((enabled: boolean) => {
        if (enabled) {
          this.refreshPush();
          this.notifyWebNotificationPermission('granted');
          return;
        }
        notificationManager.requestEnableNotification(ctx).then(() => {
          this.refreshPush();
          this.notifyWebNotificationPermission('granted');
        }).catch((err: BusinessError) => {
          hilog.warn(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'requestEnableNotification failed: %{public}d %{public}s', err.code, err.message);
          const cur = this.getNotificationPermissionState();
          this.notifyWebNotificationPermission(err.code === 1600004 ? 'denied' : cur);
        });
      }).catch(() => {
        this.notifyWebNotificationPermission(this.getNotificationPermissionState());
      });
    } catch (error) {
      const err = error as BusinessError;
      hilog.error(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'requestNotificationEnable error: %{public}s', err.message);
    }
  }

  private async postNotice(req: notificationManager.NotificationRequest, kind: string, via: string): Promise<void> {
    try {
      await notificationManager.publish(req);
    } catch (error) {
      // Use the same ID after a transient failure, so a retry can only
      // replace this notice. Never request permissions from the background.
      const err = error as BusinessError;
      hilog.warn(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'retry %{public}s %{public}d', kind, err.code);
      await new Promise<void>((resolve) => { setTimeout(resolve, 1200); });
      try {
        if (!notificationManager.isNotificationEnabledSync()) return;
        await notificationManager.publish(req);
      } catch (retryError) {
        const detail = retryError as BusinessError;
        hilog.warn(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'failed %{public}s %{public}d', kind, detail.code);
        return;
      }
    }
    hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'published %{public}s %{public}s', kind, via);
    try {
      const active = await notificationManager.getActiveNotifications();
      const present = active.some((n: notificationManager.NotificationRequest) => n.id === req.id);
      hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'active %{public}s %{public}d', kind, present ? 1 : 0);
    } catch {
      hilog.warn(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'active unknown');
    }
  }

  private publishNativeNotification(payloadJson: string): boolean {
    let payload: NativeNoticePayload = {};
    try {
      payload = JSON.parse(payloadJson) as NativeNoticePayload;
    } catch {
      return false;
    }
    const kind = payload.kind === 'attention' ? 'dot' : payload.kind === 'approval_required' ? 'approval' :
      payload.kind === 'test' ? 'test' : 'other';
    const via = payload.via === 'stream' ? 'stream' : payload.via === 'catchup' ? 'catchup' :
      payload.via === 'legacy' ? 'legacy' : 'local';
    hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'bridge %{public}s %{public}s', kind, via);
    try {
      if (!notificationManager.isNotificationEnabledSync()) {
        hilog.warn(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'disabled');
        return false;
      }
    } catch {
      hilog.warn(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'permission unknown');
      return false;
    }

    const attention = payload.kind === 'attention';
    const title = attention ? 'Cantor · Dot' :
      (payload.title && payload.title.trim().length > 0) ? payload.title.trim() : 'Cantor 通知';
    const body = attention ? '有一条重要消息，点此查看并与 Dot 对话。' :
      (payload.body && payload.body.trim().length > 0) ? payload.body.trim() : '请打开 Cantor 查看任务状态';
    const noticeId = payload.id || '';
    const threadId = attention ? (/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}-[0-9]{1,10}$/.test(noticeId)
      ? 'cantor-dot:' + noticeId : 'cantor-dot') : payload.threadId ? payload.threadId.trim() : '';
    const isUrgent = attention || payload.severity === 'urgent' || payload.kind === 'approval_required' || payload.kind === 'model_issue';
    const slotType = isUrgent
      ? notificationManager.SlotType.SOCIAL_COMMUNICATION
      : notificationManager.SlotType.SERVICE_INFORMATION;
    const notifId = ++this.nextNotificationId;

    const ctx = this.getAbilityContext();
    const bundleName = ctx.abilityInfo ? ctx.abilityInfo.bundleName : 'com.agentremote.cantor';
    const wantParams: Record<string, Object> = {};
    if (threadId.length > 0) {
      wantParams['openThreadId'] = threadId;
    }

    const agentInfo: wantAgent.WantAgentInfo = {
      wants: [
        {
          bundleName: bundleName,
          abilityName: 'EntryAbility',
          parameters: wantParams
        }
      ],
      actionType: wantAgent.OperationType.START_ABILITY,
      requestCode: notifId,
      actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
    };

    notificationManager.addSlot(slotType).catch(() => {}).finally(() => {
      wantAgent.getWantAgent(agentInfo).then((agent: WantAgent) => {
        const req: notificationManager.NotificationRequest = {
          id: notifId,
          notificationSlotType: slotType,
          tapDismissed: true,
          wantAgent: agent,
          content: {
            notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
            normal: {
              title: title,
              text: body
            }
          }
        };
        this.postNotice(req, kind, via);
      }).catch(() => {
        const fallbackReq: notificationManager.NotificationRequest = {
          id: notifId,
          notificationSlotType: slotType,
          tapDismissed: true,
          content: {
            notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
            normal: {
              title: title,
              text: body
            }
          }
        };
        this.postNotice(fallbackReq, kind, via);
      });
    });
    return true;
  }

  private clearSplashTimers(): void {
    if (this.splashCoverTimer !== -1) {
      clearTimeout(this.splashCoverTimer);
      this.splashCoverTimer = -1;
    }
    if (this.splashStartWatchdog !== -1) {
      clearTimeout(this.splashStartWatchdog);
      this.splashStartWatchdog = -1;
    }
    if (this.splashFallbackTimer !== -1) {
      clearTimeout(this.splashFallbackTimer);
      this.splashFallbackTimer = -1;
    }
    if (this.splashDetachTimer !== -1) {
      clearTimeout(this.splashDetachTimer);
      this.splashDetachTimer = -1;
    }
  }

  private stopSplashVideoSafely(): void {
    try {
      this.splashVideoController.stop();
    } catch {
      // Ignore video stop failures during teardown.
    }
  }

  private onSplashVideoStart(): void {
    if (this.splashVideoStarted || this.splashDismissed) {
      return;
    }
    this.splashVideoStarted = true;
    if (this.splashStartWatchdog !== -1) {
      clearTimeout(this.splashStartWatchdog);
      this.splashStartWatchdog = -1;
    }
    // Wait one frame (~35ms) before revealing the video surface so hardware decoder init never flashes black.
    // Frames 0..7 (~120ms) are pure #FAF5F0, making the handoff optically seamless.
    this.splashCoverTimer = setTimeout(() => {
      this.splashCoverTimer = -1;
      this.splashCoverOpacity = 0;
    }, 35);
  }

  private onSplashVideoFinish(): void {
    if (this.splashVideoFinished) {
      return;
    }
    this.splashVideoFinished = true;
    if (this.splashStartWatchdog !== -1) {
      clearTimeout(this.splashStartWatchdog);
      this.splashStartWatchdog = -1;
    }
    // Anchor the pixel-identical final frame before detaching the hardware Video surface
    // so the subsequent opacity/scale fade-out runs smoothly on a pure ArkUI Image layer.
    this.splashCoverOpacity = 0;
    this.splashEndPosterOpacity = 1;
    this.splashDetachTimer = setTimeout(() => {
      this.splashDetachTimer = -1;
      this.stopSplashVideoSafely();
      this.splashShowVideo = false;
      this.splashMinDone = true;
      if (this.activeProfile === null) {
        this.splashPageReady = true;
      }
      this.tryDismissSplash();
    }, 48);
  }

  private onSplashVideoError(): void {
    if (this.splashVideoFinished || this.splashDismissed) {
      return;
    }
    this.splashVideoFinished = true;
    if (this.splashStartWatchdog !== -1) {
      clearTimeout(this.splashStartWatchdog);
      this.splashStartWatchdog = -1;
    }
    this.stopSplashVideoSafely();
    this.splashShowVideo = false;
    this.splashCoverOpacity = 0;
    try {
      this.getUIContext().animateTo({
        duration: 320,
        curve: Curve.EaseOut
      }, () => {
        this.splashEndPosterOpacity = 1;
      });
    } catch {
      this.splashEndPosterOpacity = 1;
    }
    this.splashDetachTimer = setTimeout(() => {
      this.splashDetachTimer = -1;
      this.splashMinDone = true;
      if (this.activeProfile === null) {
        this.splashPageReady = true;
      }
      this.tryDismissSplash();
    }, 1250);
  }

  private performSplashFadeOut(): void {
    this.applySystemTheme(this.isDarkTheme, true);
    try {
      this.getUIContext().animateTo({
        duration: 420,
        curve: Curve.FastOutSlowIn,
        onFinish: () => {
          this.showSplash = false;
        }
      }, () => {
        this.splashOpacity = 0;
        this.splashScale = 1.035;
      });
    } catch {
      this.showSplash = false;
    }
  }

  private tryDismissSplash(): void {
    if (this.splashDismissed || !this.splashMinDone || !this.splashPageReady) {
      return;
    }
    this.splashDismissed = true;
    this.clearSplashTimers();
    this.splashCoverOpacity = 0;
    this.splashEndPosterOpacity = 1;
    if (this.splashShowVideo) {
      this.stopSplashVideoSafely();
      this.splashShowVideo = false;
      setTimeout(() => {
        this.performSplashFadeOut();
      }, 32);
    } else {
      this.performSplashFadeOut();
    }
  }

  private startLaunchSplashAnimation(): void {
    this.clearSplashTimers();
    this.splashVideoStarted = false;
    this.splashVideoFinished = false;

    // Watchdog: if video fails to start within 1.2s on an unsupported decoder, fall back to static hero frame.
    this.splashStartWatchdog = setTimeout(() => {
      this.splashStartWatchdog = -1;
      if (!this.splashVideoStarted && !this.splashVideoFinished && !this.splashDismissed) {
        this.onSplashVideoError();
      }
    }, 1200);

    // Hard timeout: video is 3.10s; guarantee splash exits even if network/page load stalls.
    this.splashFallbackTimer = setTimeout(() => {
      this.splashFallbackTimer = -1;
      this.splashMinDone = true;
      this.splashPageReady = true;
      this.tryDismissSplash();
    }, 4800);
  }

  aboutToDisappear(): void {
    this.noticeGeneration++;
    if (this.noticeRetry !== -1) {
      clearTimeout(this.noticeRetry);
      this.noticeRetry = -1;
    }
    this.onPageHide();
    this.clearWebExport();
    this.clearSplashTimers();
    this.stopSplashVideoSafely();
    if (this.fullScreenExitHandler !== null) {
      try {
        this.fullScreenExitHandler.exitFullScreen();
      } catch {
        // Ignore exit errors during teardown.
      }
      this.fullScreenExitHandler = null;
    }
  }

  onPageShow(): void {
    hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'page visible');
    this.refreshPush();
    this.linePageVisible = true;
    if (this.activeProfile !== null && !this.pageLoaded && !this.loadErrorMessage) this.watchNavigation();
    this.scheduleLineCheck(0);
  }

  onPageHide(): void {
    hilog.info(WEB_LOG_DOMAIN, NOTICE_LOG_TAG, 'page hidden');
    this.linePageVisible = false;
    this.clearNavigationTimer();
    this.lineCheckEpoch++;
    clearTimeout(this.lineCheckTimer);
  }

  private scheduleLineCheck(delay: number): void {
    clearTimeout(this.lineCheckTimer);
    const epoch = ++this.lineCheckEpoch;
    if (this.linePageVisible && this.activeProfile !== null) {
      this.lineCheckTimer = setTimeout(() => {
        this.checkActiveLine(epoch);
      }, delay);
    }
  }

  private noteNavigationFailure(): void {
    this.clearNavigationTimer();
    this.isLoading = false;
    if (!this.lineNavigationFailed) {
      this.navigationFailures++;
      this.lineNavigationFailed = true;
      this.scheduleLineCheck(this.lineRecoveryDelayMs);
    }
  }

  private clearNavigationTimer(): void {
    this.navigationEpoch++;
    clearTimeout(this.navigationTimer);
    this.navigationTimer = -1;
  }

  // Inspect only readiness and a boolean; never transfer any draft contents.
  // 0 = no app yet, 1 = retain this page, 2 = safe to replace.
  private async pageSwitchState(manual: boolean = false): Promise<string> {
    if (this.photoPending) return '1';
    if (!this.webAttached) return this.pageLoaded ? '1' : '0';
    const fallback = this.pageLoaded ? '1' : '0';
    const script = "typeof window.LoomaCanSwitchLine === 'function' ? " +
      "(window.LoomaCanSwitchLine(" + (manual ? "true" : "false") + ") === true ? 2 : 1) : " +
      "(typeof window.LoomaOpenThread === 'function' || " +
      "Array.from(document.querySelectorAll('textarea')).some(el => el.value) ? 1 : 0)";
    return new Promise<string>((resolve) => {
      const deadline = setTimeout(() => { resolve(fallback); }, 1200);
      try {
        this.webController.runJavaScript(script).then((value: string) => {
          clearTimeout(deadline);
          resolve(value);
        }).catch(() => {
          clearTimeout(deadline);
          resolve(fallback);
        });
      } catch {
        clearTimeout(deadline);
        resolve(fallback);
      }
    });
  }

  private watchNavigation(): void {
    this.clearNavigationTimer();
    if (!this.linePageVisible) return;
    const generation = this.navigationEpoch;
    this.navigationTimer = setTimeout(() => {
      this.checkNavigationDeadline(generation);
    }, 12000);
  }

  private async verifyMobileShell(generation: number): Promise<void> {
    const status = await this.pageSwitchState();
    if (generation !== this.pageGeneration || !this.pageLoaded || this.loadErrorMessage) return;
    // A gateway may deliver the HTML successfully while a required JS module
    // fails. In that case onPageEnd alone cannot signal a usable application.
    if (status === '0') {
      this.pageLoaded = false;
      this.noteNavigationFailure();
      this.loadErrorMessage = '页面资源加载失败，正在重试';
    } else {
      this.navigationFailures = 0;
    }
  }

  private async checkNavigationDeadline(generation: number): Promise<void> {
    if (generation !== this.navigationEpoch || !this.linePageVisible || !this.activeProfile) return;
    const status = await this.pageSwitchState();
    if (generation !== this.navigationEpoch || !this.linePageVisible || !this.activeProfile) return;
    // A slow subresource must not cause a running page to be replaced.
    if (status !== '0') {
      this.pageLoaded = true;
      this.isLoading = false;
      this.clearNavigationTimer();
      return;
    }
    try { this.webController.stop(); } catch {}
    this.pendingLoadUrl = '';
    this.noteNavigationFailure();
    this.loadErrorMessage = '页面加载超时，正在重新连接电脑';
  }

  private async tryAlternate(epoch: number, profile: ConnectionProfile, knownLineId: string,
    manual: boolean): Promise<boolean> {
    if (!knownLineId || this.switchingLine) return false;
    this.switchingLine = true;
    try {
      const candidates = this.profiles.filter((item: ConnectionProfile) => {
        const saved = this.store.getLineId(item.id);
        return !saved || saved === knownLineId;
      });
      const generation = this.pageGeneration;
      const alternate = await findHealthyAlternate(candidates, profile, knownLineId);
      if (epoch !== this.lineCheckEpoch || generation !== this.pageGeneration) return false;
      if (alternate === null) {
        if (manual) this.showTip('暂未找到这台电脑可用的备用线路');
        return false;
      }
      const status = await this.pageSwitchState(manual);
      if (epoch !== this.lineCheckEpoch || generation !== this.pageGeneration ||
        !this.profiles.some((item: ConnectionProfile) => item.id === alternate.profile.id)) return false;
      if (status !== '2' && (status !== '0' || this.pageLoaded)) {
        if (!this.heldForDraft || manual) this.showTip('已保留当前页面，暂不自动切线');
        this.heldForDraft = true;
        return false;
      }
      this.store.rememberLineId(alternate.profile.id, knownLineId);
      this.store.setActiveProfile(alternate.profile.id);
      this.connectToProfile(alternate.profile, false);
      this.lineLatencyMs = alternate.latencyMs;
      this.showTip('已切换至' + lineKind(alternate.profile) + ' · ' + alternate.latencyMs.toString() + ' ms');
      return true;
    } finally {
      this.switchingLine = false;
    }
  }

  private async selectLine(profile: ConnectionProfile): Promise<void> {
    const generation = this.pageGeneration;
    const status = await this.pageSwitchState(true);
    if (generation !== this.pageGeneration || !this.linePageVisible ||
      !this.profiles.some((item: ConnectionProfile) => item.id === profile.id)) return;
    if (status !== '2' && (status !== '0' || this.pageLoaded)) {
      this.showTip('已保留当前页面，请先处理未发送的内容或等待操作完成');
      return;
    }
    this.store.setActiveProfile(profile.id);
    this.connectToProfile(profile, false);
  }

  private async chooseAlternate(): Promise<void> {
    const profile = this.activeProfile;
    if (profile === null || this.switchingLine) return;
    const lineId = this.store.getLineId(profile.id);
    if (!lineId) {
      this.showTip('尚未确认电脑身份，请从线路管理中选择');
      return;
    }
    clearTimeout(this.lineCheckTimer);
    const epoch = ++this.lineCheckEpoch;
    await this.tryAlternate(epoch, profile, lineId, true);
    if (epoch === this.lineCheckEpoch) this.scheduleLineCheck(1000);
  }

  private async checkActiveLine(epoch: number): Promise<void> {
    const profile = this.activeProfile;
    if (profile === null || epoch !== this.lineCheckEpoch) {
      return;
    }
    const knownLineId = this.store.getLineId(profile.id);
    const current = await probeLine(profile);
    if (epoch !== this.lineCheckEpoch) {
      return;
    }
    if (current !== null && (!knownLineId || current.lineId === knownLineId)) {
      this.lineLatencyMs = current.latencyMs;
      this.lineFailures = 0;
      if (current.lineId) {
        this.store.rememberLineId(profile.id, current.lineId);
      }
      if (this.lineNavigationFailed && (!this.isLoading || this.loadErrorMessage)) {
        // A healthy /health does not guarantee that the gateway serves /m.
        if (this.navigationFailures >= 2 && knownLineId) {
          if (await this.tryAlternate(epoch, profile, knownLineId, false) || epoch !== this.lineCheckEpoch) return;
        }
        const status = await this.pageSwitchState();
        if (epoch !== this.lineCheckEpoch) return;
        if (status !== '0' || this.pageLoaded) {
          this.lineNavigationFailed = false;
          this.loadErrorMessage = '';
          this.scheduleLineCheck(4000);
          return;
        }
        this.lineNavigationFailed = false;
        this.lineRecoveryDelayMs = Math.min(this.lineRecoveryDelayMs * 2, 15000);
        this.reloadCurrent();
        // A refresh does not run connectToProfile. Keep monitoring even if
        // the next navigation callback never arrives.
        this.scheduleLineCheck(this.lineRecoveryDelayMs);
        return;
      }
      if (!this.isLoading && !this.lineNavigationFailed) {
        this.heldForDraft = false;
        this.lineRecoveryDelayMs = 1000;
      }
    } else {
      this.lineLatencyMs = -1;
      this.lineFailures++;
      this.lineRecoveryDelayMs = 1000;
      if ((this.lineFailures >= 2 || this.lineNavigationFailed) && knownLineId) {
        if (await this.tryAlternate(epoch, profile, knownLineId, false) || epoch !== this.lineCheckEpoch) return;
      }
    }
    this.scheduleLineCheck(this.lineFailures === 0 ? 15000 : Math.min(1500 * Math.pow(2, this.lineFailures - 1), 15000));
  }

  aboutToAppear(): void {
    this.clearExpiredPhotos();
    const context = this.getAbilityContext();
    this.refreshPush();
    this.store.init(context);
    this.profiles = this.store.loadProfiles();
    if (this.pendingPairUrl.trim().length > 0) {
      const incoming = this.pendingPairUrl.trim();
      this.pendingPairUrl = '';
      this.handleNewEndpoint(incoming);
      return;
    }
    const savedActiveId = this.store.getActiveProfileId();
    if (this.profiles.length > 0) {
      let chosen: ConnectionProfile = this.profiles[0];
      for (let i = 0; i < this.profiles.length; i++) {
        if (this.profiles[i].id === savedActiveId) {
          chosen = this.profiles[i];
          break;
        }
      }
      this.activeProfile = chosen;
      this.triedAutoReauthProfileId = '';
      // Resolve session cookies after ArkWeb has attached, not during cold startup.
      this.pendingLoadUrl = chosen.pairUrl;
      this.restoreSessionOnAttach = true;
      this.initialWebUrl = 'about:blank';
      this.currentPageUrl = this.pendingLoadUrl;
    }
  }

  onBackPress(): boolean {
    if (this.fullScreenExitHandler !== null) {
      try {
        this.fullScreenExitHandler.exitFullScreen();
      } catch {
        // Ignore fullscreen exit errors.
      }
      this.fullScreenExitHandler = null;
      return true;
    }
    if (this.showManagerSheet) {
      this.showManagerSheet = false;
      return true;
    }
    if (this.activeProfile !== null && this.webAttached) {
      try {
        if (this.webController.accessBackward()) {
          this.webController.backward();
          return true;
        }
      } catch {
        // Ignore controller errors when navigating back.
      }
    }
    const now = Date.now();
    if (now - this.lastBackPressAt < 2000) {
      return false;
    }
    this.lastBackPressAt = now;
    this.showTip('再按一次返回键退出');
    return true;
  }

  private loadIntoWeb(targetUrl: string): void {
    this.watchNavigation();
    const headers: Array<webview.WebHeader> = [
      { headerKey: 'X-Pinggy-No-Screen', headerValue: '1' },
      { headerKey: 'X-Pinggy-No-Screen-Cookie', headerValue: 'true' }
    ];
    try {
      this.webController.loadUrl(targetUrl, headers);
    } catch (error) {
      const err = error as BusinessError;
      hilog.error(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'loadUrl failed: %{public}d', err.code);
      this.noteNavigationFailure();
      this.loadErrorMessage = '页面跳转失败 (' + err.code.toString() + ')';
    }
  }

  private connectToProfile(profile: ConnectionProfile, usePairUrl: boolean): void {
    this.restoreSessionOnAttach = false;
    const targetUrl = navigationUrl(profile, usePairUrl);
    this.clearWebExport();
    this.pageGeneration += 1;
    this.navigationFailures = 0;
    this.pageLoaded = false;
    this.heldForDraft = false;
    this.watchNavigation();
    this.activeProfile = profile;
    this.lineFailures = 0;
    this.lineLatencyMs = -1;
    this.lineNavigationFailed = false;
    this.lineRecoveryDelayMs = 1000;
    this.scheduleLineCheck(0);
    this.triedAutoReauthProfileId = '';
    this.loadErrorMessage = '';
    this.showManagerSheet = false;
    this.currentPageUrl = targetUrl;

    if (!this.initialWebUrl) {
      this.pendingLoadUrl = targetUrl;
      this.initialWebUrl = 'about:blank';
    } else if (this.webAttached && this.pendingLoadUrl.length === 0) {
      this.loadIntoWeb(targetUrl);
    } else {
      this.pendingLoadUrl = targetUrl;
    }
  }

  private handleNewEndpoint(rawValue: string): void {
    const saved = this.store.upsertFromInput(rawValue);
    if (saved === null) {
      this.showTip('无效的链接，请扫描或粘贴配对二维码');
      return;
    }
    this.profiles = this.store.loadProfiles();
    this.manualUrlInput = '';
    this.showTip('已连接：' + saved.label);
    this.store.rememberLineId(saved.id, '');
    this.connectToProfile(saved, true);
  }

  private startQrScan(): void {
    const options: scanBarcode.ScanOptions = {
      scanTypes: [scanCore.ScanType.ALL],
      enableMultiMode: false,
      enableAlbum: true
    };
    const context = this.getAbilityContext();
    scanBarcode.startScanForResult(context, options)
      .then((result: scanBarcode.ScanResult) => {
        const scanned = (result.originalValue || '').trim();
        if (!scanned) {
          this.showTip('未识别到二维码内容');
          return;
        }
        this.handleNewEndpoint(scanned);
      })
      .catch((error: BusinessError) => {
        if (error.code !== 1000500002) {
          this.showTip('扫码未完成：' + error.message);
        }
      });
  }

  private reloadCurrent(): void {
    if (this.activeProfile === null) {
      return;
    }
    const recover = this.loadErrorMessage.length > 0;
    this.loadErrorMessage = '';
    if (this.webAttached) {
      if (recover) {
        // Reloading an internal WebView error URL can leave a blank page.
        this.loadIntoWeb(profileBase(this.activeProfile) + '/m');
        return;
      }
      try {
        this.watchNavigation();
        this.webController.refresh();
      } catch {
        this.connectToProfile(this.activeProfile, false);
      }
    }
  }

  private sanitizeFileName(rawName: string): string {
    const cleaned = rawName.trim().replace(/[<>:"/\\|?*]/g, '_');
    if (cleaned.length === 0) {
      return 'download_' + Date.now().toString();
    }
    return cleaned.length > 64 ? cleaned.slice(cleaned.length - 64) : cleaned;
  }

  private startMediaDownload(url: string, fileName: string): void {
    const cleanUrl = url.trim();
    if (cleanUrl.length === 0 || !this.webAttached) {
      return;
    }
    if (!this.downloads.reserve(cleanUrl, this.sanitizeFileName(fileName))) {
      this.showTip('下载正在准备中，请稍候');
      return;
    }
    try {
      this.webController.startDownload(cleanUrl);
    } catch (error) {
      const err = error as BusinessError;
      this.downloads.takeName(cleanUrl);
      hilog.error(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'startDownload failed: %{public}d', err.code);
      this.showTip('启动下载失败');
    }
  }

  private async chooseDownloadedFile(id: string, name: string, size: number, generation: number): Promise<string> {
    let result = 'failed';
    try {
      // A save picker creates a file even if a subsequent request fails. Only
      // open it after the final byte is already in the private cache.
      if (generation !== this.pageGeneration) return 'cancelled';
      if (!(await this.downloads.ready(id, size))) return 'incomplete';
      if (generation !== this.pageGeneration) return 'cancelled';
      const savePicker = new picker.DocumentViewPicker(this.getAbilityContext());
      const options = new picker.DocumentSaveOptions();
      options.newFileNames = [name];
      const uris = await savePicker.save(options);
      if (generation !== this.pageGeneration || !uris || uris.length === 0) return 'cancelled';
      if (!this.downloads.setDestination(id, uris[0])) return 'failed';
      result = await this.downloads.finish(id, true) ? 'saved' : 'failed';
    } catch (error) {
      const err = error as BusinessError;
      hilog.warn(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'File export failed: %{public}d', err.code);
    } finally {
      await this.downloads.finish(id, false);
    }
    return result;
  }

  private queueDownloadedFile(id: string, name: string, size: number, generation: number,
    done: (status: string) => void): void {
    this.downloadPickerQueue = this.downloadPickerQueue.then(async () => {
      const status = await this.chooseDownloadedFile(id, name, size, generation);
      done(status);
    }).catch(() => { done('failed'); });
  }

  private clearWebExport(): void {
    const id = this.exportId;
    this.exportId = '';
    this.pickerPending = false;
    clearTimeout(this.exportTimer);
    if (id) this.downloads.finish(id, false);
  }

  private exportReply(id: string, state: string, next: number, generation: number): void {
    if (generation !== this.pageGeneration || this.exportId !== id) return;
    if (state !== 'next') this.clearWebExport();
    // id is restricted to 32 hex digits. No path or content crosses this callback.
    const script = 'window.LoomaFileSaveAck && window.LoomaFileSaveAck("' + id + '","' +
      state + '",' + next.toString() + ')';
    try {
      this.webController.runJavaScript(script).catch(() => {
        if (this.exportId === id) this.clearWebExport();
      });
    } catch {
      if (this.exportId === id) this.clearWebExport();
    }
  }

  private handleFileBlock(id: string, action: string, offset: number, value: string): boolean {
    if (!/^[0-9a-f]{32}$/.test(id) || !this.webAttached || !this.pageLoaded || !this.activeProfile ||
        this.currentPageUrl.split(/[?#]/)[0] !== profileBase(this.activeProfile) + '/m' ||
        !Number.isSafeInteger(offset) || offset < 0) return false;
    const generation = this.pageGeneration;
    if (action === 'start') {
      if (this.exportId || !value || value.length > 512 ||
          (offset === 0 && !/\.(txt|csv|log|md)$/i.test(value))) return false;
      this.exportName = this.sanitizeFileName(value);
      this.exportSize = offset;
      if (!this.downloads.stage(id, this.getAbilityContext().cacheDir, this.exportName, '', offset)) return false;
      this.exportId = id;
      this.exportTimer = setTimeout(() => { if (this.exportId === id) this.clearWebExport(); }, 60000);
      return true;
    }
    if (this.exportId !== id) return false;
    if (action === 'cancel') {
      this.clearWebExport();
      return true;
    }
    if (this.pickerPending) return false;
    if (action === 'save' && offset === this.exportSize) {
      this.pickerPending = true;
      clearTimeout(this.exportTimer);
      this.queueDownloadedFile(id, this.exportName, offset, generation,
        (status: string) => { this.exportReply(id, status, offset, generation); });
      return true;
    }
    if (action !== 'part' || value.length > 349528) return false;
    try {
      const bytes: Uint8Array = value ? this.base64Helper.decodeSync(value) : new Uint8Array(0);
      if (!bytes.length && this.exportSize !== 0) return false;
      clearTimeout(this.exportTimer);
      this.exportTimer = setTimeout(() => { if (this.exportId === id) this.clearWebExport(); }, 60000);
      this.downloads.append(id, offset, bytes).then((ok: boolean) => {
        this.exportReply(id, ok ? 'next' : 'failed', offset + bytes.length, generation);
      }).catch(() => { this.exportReply(id, 'failed', offset, generation); });
      return true;
    } catch {
      this.clearWebExport();
      return false;
    }
  }

  private setupDownloadDelegate(): void {
    this.downloadDelegate.onBeforeDownload((item: webview.WebDownloadItem) => {
      const rawSuggested = (item.getSuggestedFileName() || '').trim();
      const id = item.getGuid();
      let url = '';
      try {
        url = item.getOriginalUrl() || item.getUrl();
      } catch {
        url = item.getUrl();
      }
      const pending = this.downloads.takeName(url);
      // Unsolicited navigation must not start caching external files. Older
      // Cantor pages also use local blob: links for verified attachments.
      if (this.legacyDownloads.size >= 4 || !this.activeProfile ||
          (!pending && !matchesProfile(this.activeProfile, url) &&
          !url.startsWith('blob:' + this.activeProfile.origin + '/'))) {
        item.cancel();
        this.showTip('无法下载此链接，请检查来源或稍后重试');
        return;
      }
      if (!id) {
        item.cancel();
        this.showTip('下载标识缺失，请重试');
        return;
      }
      const suggestedLooksGeneric = rawSuggested.length === 0
        || rawSuggested.toLowerCase() === 'file'
        || rawSuggested.toLowerCase() === 'download'
        || (!rawSuggested.includes('.') && pending.includes('.'));
      const chosenName = this.sanitizeFileName(
        (pending.length > 0 && (suggestedLooksGeneric || pending.includes('.')))
          ? pending
          : (rawSuggested.length > 0 ? rawSuggested : pending)
      );
      const generation = this.pageGeneration;
      try {
        const path = this.downloads.stage(id, this.getAbilityContext().cacheDir, chosenName, '');
        if (!path) { item.cancel(); return; }
        this.legacyDownloads.set(id, { name: chosenName, generation: generation });
        item.start(path);
      } catch {
        this.legacyDownloads.delete(id);
        this.downloads.finish(id, false);
        item.cancel();
        this.showTip('无法暂存下载，请检查手机空间');
      }
    });

    this.downloadDelegate.onDownloadFinish((item: webview.WebDownloadItem) => {
      const id = item.getGuid();
      const info = this.legacyDownloads.get(id);
      this.legacyDownloads.delete(id);
      if (!info) return;
      let expected = -1;
      try {
        const declared = item.getTotalBytes();
        expected = declared > 0 ? declared : item.getReceivedBytes();
      } catch {}
      this.queueDownloadedFile(id, info.name, expected, info.generation, (status: string) => {
        if (status === 'cancelled' || info.generation !== this.pageGeneration) return;
        this.showTip(status === 'saved' ? '已保存到手机文件' :
          (status === 'incomplete' ? '未完整下载，请重试' : '保存失败，请检查手机空间或更换位置'));
      });
    });

    this.downloadDelegate.onDownloadFailed((item: webview.WebDownloadItem) => {
      const id = item.getGuid();
      const info = this.legacyDownloads.get(id);
      this.legacyDownloads.delete(id);
      this.downloads.finish(id, false);
      if (info && info.generation === this.pageGeneration) this.showTip('文件未下载完成，请重试');
    });

    try {
      this.webController.setDownloadDelegate(this.downloadDelegate);
    } catch (error) {
      const err = error as BusinessError;
      hilog.error(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'setDownloadDelegate failed: %{public}s', err.message);
    }
  }

  private formatHttpErrorMessage(statusCode: number): string {
    if (statusCode === 401 || statusCode === 403) {
      return `连接鉴权已失效或缺少配对令牌 (HTTP ${statusCode})，请重新扫码配对或切换线路`;
    }
    if (statusCode === 530) {
      return '公网隧道已离线 (Cloudflare 1033 / HTTP 530)，请切换备用线路或重新扫码';
    }
    if (statusCode === 502 || statusCode === 503 || statusCode === 504) {
      return `电脑端服务暂时不可达 (HTTP ${statusCode})，请稍后重试或切换线路`;
    }
    return `服务端响应异常 (HTTP ${statusCode})，请重试连接或重新扫码`;
  }

  private isDeadTunnelTitle(rawTitle: string): boolean {
    const t = rawTitle.trim().toLowerCase();
    if (!t) {
      return false;
    }
    return t.includes('error 1033')
      || t.includes('cloudflare tunnel error')
      || t.includes('502 bad gateway')
      || t.includes('503 service')
      || t.includes('504 gateway')
      || t.includes('tunnel not found');
  }

  private handleTopSafeAreaTap(): void {
    const now = Date.now();
    if (now - this.lastTopSafeTapAt <= 480) {
      this.lastTopSafeTapAt = 0;
      this.showManagerSheet = true;
      return;
    }
    this.lastTopSafeTapAt = now;
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column() {
        if (this.activeProfile === null) {
          this.WelcomeView()
        } else {
          if (this.isLoading && this.loadProgress > 0 && this.loadProgress < 100) {
            Progress({ value: this.loadProgress, total: 100, type: ProgressType.Linear })
              .width('100%')
              .height(2)
              .color(this.palette.accent)
              .backgroundColor(this.palette.bg)
          }
          Stack() {
            Web({ src: this.initialWebUrl, controller: this.webController })
              .width('100%')
              .height('100%')
              .backgroundColor(this.palette.bg)
              .javaScriptAccess(true)
              .domStorageAccess(true)
              .databaseAccess(true)
              .fileAccess(false)
              .imageAccess(true)
              .onlineImageAccess(true)
              .mixedMode(MixedMode.None)
              .zoomAccess(false)
              .javaScriptProxy({
                object: this.nativeBridge,
                name: 'HarmonyBridge',
                methodList: [
                  'openScanner',
                  'openLineManager',
                  'reloadPage',
                  'supportsCameraCapture',
                  'getActiveLabel',
                  'syncTheme',
                  'syncPalette',
                  'downloadFile',
                  'saveFileBlock',
                  'requestNotificationPermission',
                  'getNotificationPermission',
                  'showNotification',
                  'recordNoticeStage',
                  'consumePendingShare',
                  'readSharedFileChunk',
                  'releaseSharedFiles'
                ],
                controller: this.webController
              })
              .onControllerAttached(() => {
                this.webAttached = true;
                try {
                  this.webController.setCustomUserAgent('Looma/1.0 (AgentRemote; HarmonyOS; Mobile)');
                } catch {
                  // Ignore custom UA errors on older ArkWeb builds.
                }
                this.setupDownloadDelegate();
              })
              .onProgressChange((event) => {
                if (event) {
                  this.loadProgress = event.newProgress;
                  this.isLoading = event.newProgress < 100;
                }
              })
              .onOverrideUrlLoading((request) => {
                if (!request.isMainFrame()) {
                  return false;
                }
                const url = request.getRequestUrl();
                if (url === 'about:blank' || (this.activeProfile !== null && matchesProfile(this.activeProfile, url))) {
                  return false;
                }
                // Do not replace the paired app with another site or a late
                // redirect from a previously selected computer.
                if (request.isRequestGesture() && !request.isRedirect() && /^https?:\/\//i.test(url)) {
                  try {
                    this.getAbilityContext().openLink(url).catch(() => { this.showTip('链接打开失败'); });
                  } catch {
                    this.showTip('链接打开失败');
                  }
                }
                return true;
              })
              .onPageBegin((event) => {
                if (event && event.url && event.url !== 'about:blank' && this.activeProfile !== null &&
                  !matchesProfile(this.activeProfile, event.url)) {
                  return;
                }
                this.clearWebExport();
                this.pageGeneration += 1;
                this.pageLoaded = false;
                if (this.navigationTimer === -1) this.watchNavigation();
                this.isLoading = true;
                this.loadErrorMessage = '';
                if (event && event.url) {
                  this.currentPageUrl = event.url;
                }
              })
              .onPageEnd((event) => {
                if (event && event.url && event.url !== 'about:blank' && this.activeProfile !== null &&
                  !matchesProfile(this.activeProfile, event.url)) {
                  return;
                }
                this.isLoading = false;
                if (event && event.url) {
                  this.currentPageUrl = event.url;
                  if (event.url === 'about:blank' && this.pendingLoadUrl.length > 0) {
                    const nextUrl = this.restoreSessionOnAttach && this.activeProfile !== null
                      ? navigationUrl(this.activeProfile, false) : this.pendingLoadUrl;
                    this.restoreSessionOnAttach = false;
                    this.pendingLoadUrl = '';
                    this.loadIntoWeb(nextUrl);
                    return;
                  }
                  if (event.url !== 'about:blank') {
                    if (!this.loadErrorMessage && event.url.indexOf('/connect/') < 0) {
                      if (this.lineFailures > 0 || this.lineNavigationFailed || this.switchingLine) {
                        this.scheduleLineCheck(0);
                      }
                      this.clearNavigationTimer();
                      this.pageLoaded = true;
                      this.lineNavigationFailed = false;
                      if (event.url.split(/[?#]/)[0].endsWith('/m')) {
                        this.verifyMobileShell(this.pageGeneration);
                      } else {
                        this.navigationFailures = 0;
                      }
                    }
                    this.splashPageReady = true;
                    this.tryDismissSplash();
                    this.deliverPendingThreadToWeb();
                    this.notifyWebPendingShare();
                  }
                }
                try {
                  webview.WebCookieManager.saveCookieAsync().catch(() => {});
                } catch {
                  // Ignore cookie flush warnings on unsupported URLs.
                }
              })
              .onTitleReceive((event) => {
                if (event && event.title && this.isDeadTunnelTitle(event.title)) {
                  this.isLoading = false;
                  this.noteNavigationFailure();
                  this.loadErrorMessage = '公网隧道或服务端已断开，请稍后重试或切换线路';
                  this.splashPageReady = true;
                  this.tryDismissSplash();
                }
              })
              .onErrorReceive((event) => {
                if (event && event.request.isMainFrame()) {
                  const failedUrl = event.request.getRequestUrl();
                  if (this.activeProfile !== null && !matchesProfile(this.activeProfile, failedUrl)) {
                    return;
                  }
                  const errCode = event.error.getErrorCode();
                  if (errCode === -3) {
                    return;
                  }
                  this.isLoading = false;
                  this.noteNavigationFailure();
                  hilog.error(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'onErrorReceive code=%{public}d', errCode);
                  this.loadErrorMessage = '暂时无法连接电脑 (' + errCode.toString() + ')';
                  this.splashPageReady = true;
                  this.tryDismissSplash();
                }
              })
              .onHttpErrorReceive((event) => {
                if (event && event.request.isMainFrame()) {
                  const statusCode = event.response.getResponseCode();
                  const reqUrl = event.request.getRequestUrl();
                  if (this.activeProfile !== null && !matchesProfile(this.activeProfile, reqUrl)) {
                    return;
                  }
                  hilog.warn(WEB_LOG_DOMAIN, WEB_LOG_TAG, 'onHttpErrorReceive status=%{public}d', statusCode);
                  if (statusCode === 401 || statusCode === 403) {
                    if (
                      this.activeProfile !== null
                      && this.activeProfile.pairUrl.indexOf('/connect/') >= 0
                      && reqUrl.indexOf('/connect/') < 0
                      && this.triedAutoReauthProfileId !== this.activeProfile.id
                    ) {
                      this.triedAutoReauthProfileId = this.activeProfile.id;
                      this.loadIntoWeb(this.activeProfile.pairUrl);
                      return;
                    }
                    this.isLoading = false;
                    this.clearNavigationTimer();
                    this.loadErrorMessage = this.formatHttpErrorMessage(statusCode);
                    this.splashPageReady = true;
                    this.tryDismissSplash();
                    return;
                  }
                  if (statusCode >= 500) {
                    this.noteNavigationFailure();
                    this.isLoading = false;
                    this.loadErrorMessage = this.formatHttpErrorMessage(statusCode);
                    this.splashPageReady = true;
                    this.tryDismissSplash();
                  }
                }
              })
              .onFullScreenEnter((event: FullScreenEnterEvent) => {
                if (event && event.handler) {
                  this.fullScreenExitHandler = event.handler;
                }
              })
              .onFullScreenExit(() => {
                this.fullScreenExitHandler = null;
              })
              .onShowFileSelector((event) => {
                if (!event) {
                  return false;
                }
                const context = this.getAbilityContext();
                const generation = this.pageGeneration;
                if (event.fileSelector.isCapture() &&
                  event.fileSelector.getAcceptType().some((type: string) => type.toLowerCase().startsWith('image/'))) {
                  this.capturePhoto(generation).then((uris: string[]) => {
                    event.result.handleFileList(generation === this.pageGeneration ? uris : []);
                  }, () => { event.result.handleFileList([]); });
                  return true;
                }
                const docPicker = new picker.DocumentViewPicker(context);
                const opts = new picker.DocumentSelectOptions();
                opts.maxSelectNumber = 10;
                docPicker.select(opts)
                  .then((uris: Array<string>) => {
                    event.result.handleFileList(generation === this.pageGeneration ? uris : []);
                  })
                  .catch(() => {
                    event.result.handleFileList([]);
                  });
                return true;
              })

            if (this.loadErrorMessage.length > 0) {
              this.OfflineOverlay()
            }
          }
          .width('100%')
          .layoutWeight(1)
        }
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.palette.bg)
      .padding({
        top: this.topRectHeight,
        bottom: this.bottomRectHeight
      })

      if (!this.showSplash && !this.showManagerSheet && this.topRectHeight > 0) {
        Row()
          .width('100%')
          .height(this.topRectHeight)
          .position({ x: 0, y: 0 })
          .backgroundColor('#00000000')
          .onClick(() => {
            this.handleTopSafeAreaTap();
          })
      }

      if (this.showManagerSheet) {
        this.ConnectionManagerModal()
      }

      if (this.showSplash) {
        this.LoomaSplashOverlay()
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.palette.bg)
  }

  @Builder
  LoomaSplashOverlay() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.splashShowVideo) {
        Video({
          src: $rawfile('cantor_splash_v4.mp4'),
          previewUri: $rawfile('cantor_splash_bg.png'),
          controller: this.splashVideoController
        })
          .width('100%')
          .height('100%')
          .backgroundColor('#FAF5F0')
          .muted(true)
          .autoPlay(true)
          .controls(false)
          .loop(false)
          .objectFit(ImageFit.Contain)
          .onStart(() => {
            this.onSplashVideoStart();
          })
          .onFinish(() => {
            this.onSplashVideoFinish();
          })
          .onError(() => {
            this.onSplashVideoError();
          })
      }

      Image($rawfile('cantor_splash_end.jpg'))
        .width('100%')
        .height('100%')
        .objectFit(ImageFit.Contain)
        .opacity(this.splashEndPosterOpacity)

      if (this.splashCoverOpacity > 0) {
        Column()
          .width('100%')
          .height('100%')
          .backgroundColor('#FAF5F0')
          .opacity(this.splashCoverOpacity)
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#FAF5F0')
    .hitTestBehavior(HitTestMode.Block)
    .opacity(this.splashOpacity)
    .scale({ x: this.splashScale, y: this.splashScale })
    .onAppear(() => {
      this.startLaunchSplashAnimation();
    })
  }

  @Builder
  PushStatusRow() {
    if (this.pushStatus) {
      Row({ space: 8 }) {
        Text(this.pushStatus)
          .fontSize(13)
          .fontColor(this.palette.muted)
          .layoutWeight(1)
        Button('检查通知')
          .height(40)
          .fontSize(14)
          .fontColor(this.palette.accent)
          .backgroundColor(Color.Transparent)
          .onClick(() => { this.refreshPush(true); })
      }
      .width('100%')
    }
  }

  @Builder
  WelcomeView() {
    Column({ space: 22 }) {
      Blank().layoutWeight(1)

      Column({ space: 8 }) {
        Text('Cantor')
          .fontSize(28)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.palette.text)
        Text('Codex · Antigravity · DeepSeek 任务跟进')
          .fontSize(14)
          .fontColor(this.palette.muted)
      }

      Column({ space: 12 }) {
        Button('扫码配对电脑')
          .width('100%')
          .height(50)
          .fontSize(16)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.palette.accentText)
          .backgroundColor(this.palette.accent)
          .borderRadius(14)
          .onClick(() => {
            this.startQrScan();
          })

        Text('在电脑端运行 start-remote.bat 后扫码即可连接')
          .fontSize(13)
          .fontColor(this.palette.muted)
          .textAlign(TextAlign.Center)
      }
      .width('100%')

      Column({ space: 10 }) {
        TextInput({ placeholder: '或粘贴配对链接', text: this.manualUrlInput })
          .width('100%')
          .height(44)
          .fontSize(14)
          .fontColor(this.palette.text)
          .placeholderColor(this.palette.muted)
          .backgroundColor(this.palette.surface)
          .borderRadius(12)
          .onChange((val: string) => {
            this.manualUrlInput = val;
          })

        if (this.manualUrlInput.trim().length > 0) {
          Button('连接')
            .width('100%')
            .height(42)
            .fontSize(14)
            .fontColor(this.palette.text)
            .backgroundColor(this.palette.subtle)
            .borderRadius(12)
            .onClick(() => {
              this.handleNewEndpoint(this.manualUrlInput);
            })
        }
      }
      .width('100%')

      this.PushStatusRow()
      Blank().layoutWeight(1.2)
    }
    .width('100%')
    .height('100%')
    .padding({ left: 24, right: 24 })
  }

  @Builder
  OfflineOverlay() {
    Stack({ alignContent: Alignment.Center }) {
      Column({ space: 14 }) {
        Text('连接中断')
          .fontSize(18)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.palette.text)

        Text(this.loadErrorMessage)
          .fontSize(13)
          .fontColor('#EF6F6C')
          .textAlign(TextAlign.Center)

        Button('重试连接')
          .width('100%')
          .height(44)
          .fontSize(15)
          .fontColor(this.palette.accentText)
          .backgroundColor(this.palette.accent)
          .borderRadius(12)
          .onClick(() => {
            if (this.activeProfile !== null) {
              this.connectToProfile(this.activeProfile, false);
            }
          })

        if (this.profiles.length > 1) {
          Button('切换备用线路')
            .width('100%')
            .height(42)
            .fontSize(14)
            .fontColor(this.palette.text)
            .backgroundColor(this.palette.subtle)
            .borderRadius(12)
            .onClick(() => {
              this.chooseAlternate();
            })
        }

        Button('重新扫码')
          .width('100%')
          .height(42)
          .fontSize(14)
          .fontColor(this.palette.text)
          .backgroundColor(this.palette.subtle)
          .borderRadius(12)
          .onClick(() => {
            this.startQrScan();
          })

        Button('管理 / 粘贴线路')
          .width('100%')
          .height(40)
          .fontSize(13)
          .fontColor(this.palette.muted)
          .backgroundColor(this.palette.bg)
          .borderRadius(12)
          .onClick(() => {
            this.showManagerSheet = true;
          })

        Text('任何页面下双击顶部状态栏也可随时呼出线路管理')
          .fontSize(11)
          .fontColor(this.palette.muted)
          .textAlign(TextAlign.Center)
      }
      .width('84%')
      .padding(22)
      .backgroundColor(this.palette.surface)
      .borderRadius(18)
      .border({ width: 1, color: this.palette.border })
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#EB' + this.palette.bg.substring(1))
  }

  @Builder
  ConnectionManagerModal() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#88000000')
        .onClick(() => {
          this.showManagerSheet = false;
        })

      Scroll() {
        Column({ space: 12 }) {
          Row() {
            Text('连接线路')
              .fontSize(19)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.palette.text)
              .layoutWeight(1)
            Button('关闭')
              .height(40)
              .fontSize(14)
              .fontColor(this.palette.muted)
              .backgroundColor(Color.Transparent)
              .onClick(() => { this.showManagerSheet = false; })
          }
          .width('100%')

          Button('扫码配对新线路')
            .width('100%')
            .height(44)
            .fontSize(15)
            .fontColor(this.palette.accentText)
            .backgroundColor(this.palette.accent)
            .borderRadius(12)
            .onClick(() => {
              this.showManagerSheet = false;
              this.startQrScan();
            })

          Row({ space: 8 }) {
            TextInput({ placeholder: '或粘贴配对链接', text: this.manualUrlInput })
              .layoutWeight(1)
              .height(42)
              .fontSize(13)
              .fontColor(this.palette.text)
              .placeholderColor(this.palette.muted)
              .backgroundColor(this.palette.bg)
              .borderRadius(10)
              .onChange((val: string) => {
                this.manualUrlInput = val;
              })

            Button('连接')
              .height(42)
              .fontSize(13)
              .fontColor(this.palette.text)
              .backgroundColor(this.palette.subtle)
              .borderRadius(10)
              .onClick(() => {
                this.handleNewEndpoint(this.manualUrlInput);
              })
          }
          .width('100%')

          this.PushStatusRow()
          if (this.profiles.length > 0) {
            Column({ space: 8 }) {
              ForEach(this.profiles, (item: ConnectionProfile) => {
                Row({ space: 8 }) {
                  Column({ space: 6 }) {
                    Text(lineTitle(item.origin))
                      .fontSize(14)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(this.palette.text)
                      .width('100%')
                      .maxLines(2)
                      .wordBreak(WordBreak.BREAK_ALL)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                    Row({ space: 6 }) {
                      if (this.activeProfile?.id === item.id) {
                        Text('当前')
                          .fontSize(11)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.palette.accentText)
                          .backgroundColor(this.palette.accent)
                          .padding({ left: 6, right: 6, top: 2, bottom: 2 })
                          .borderRadius(5)
                      }
                      Text(lineDescription(lineKind(item), item.origin, item.label,
                        this.activeProfile?.id === item.id ? this.lineLatencyMs : -1))
                        .fontSize(12)
                        .fontColor(this.palette.muted)
                        .layoutWeight(1)
                    }
                    .width('100%')
                  }
                  .alignItems(HorizontalAlign.Start)
                  .layoutWeight(1)
                  .clip(true)
                  .onClick(() => {
                    this.selectLine(item);
                  })

                  Button('删除')
                    .width(52)
                    .height(44)
                    .fontSize(13)
                    .fontColor(this.palette.danger)
                    .backgroundColor(Color.Transparent)
                    .padding({ left: 4, right: 4 })
                    .accessibilityText('删除线路 ' + lineTitle(item.origin))
                    .onClick(() => {
                      const nextList = this.store.removeProfile(item.id);
                      this.profiles = nextList;
                      if (this.activeProfile?.id === item.id) {
                        this.activeProfile = nextList.length > 0 ? nextList[0] : null;
                        if (this.activeProfile !== null) {
                          this.connectToProfile(this.activeProfile, false);
                        } else {
                          this.clearNavigationTimer();
                          this.scheduleLineCheck(0);
                          this.initialWebUrl = '';
                          this.webAttached = false;
                        }
                      }
                    })
                }
                .width('100%')
                .padding({ left: 12, right: 4, top: 11, bottom: 11 })
                .backgroundColor(this.activeProfile?.id === item.id ? this.palette.subtle : this.palette.bg)
                .borderRadius(14)
                .border({
                  width: 1,
                  color: this.activeProfile?.id === item.id ? this.palette.accent : this.palette.border
                })
              }, (item: ConnectionProfile) => item.id)
            }
            .width('100%')
          }
        }
        .width('100%')
        .padding({ left: 18, right: 18, top: 12, bottom: this.bottomRectHeight + 18 })
      }
      .width('100%')
      .constraintSize({ maxHeight: '86%' })
      .scrollBar(BarState.Auto)
      .backgroundColor(this.palette.surface)
      .borderRadius({ topLeft: 22, topRight: 22 })
      .clip(true)
      .border({ width: { top: 1 }, color: this.palette.border })
    }
    .width('100%')
    .height('100%')
  }
}
