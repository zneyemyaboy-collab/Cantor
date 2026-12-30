// Shared parser for the desktop receipt and the mobile draft. In a
// record viewer a time after a media label is a duration, not a sender.
const WECHAT_HEADER_RE = /^([^\r\n:：]{1,200}?)\s+((?:\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?\s+)?\d{1,2}:\d{2}(?::\d{2})?)$/;
const WECHAT_CN_DATE_TAIL_RE = /\s+\d{4}年\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2}(?::\d{2})?$/;
const WECHAT_NON_BODY_NEXT_RE = /^(?:聊天记录|【嵌套记录|【\/嵌套记录】|(?:文件|图片|视频|语音|动画表情)(?:\s|$)|未下载(?:\s|$))/;
const WECHAT_COLON_HEADER_RE = /^([^\r\n:：]{1,36})[：:]\s*$/;
const WECHAT_DATE_SEP_RE = /^[—\-–=_]{2,}\s*\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?.*\s*[—\-–=_]{0,}$/;
const WECHAT_MEDIA_TAG_RE = /\[(?:图片|文件|视频|语音|动画表情|链接|聊天记录|位置|小程序|音乐)(?:[^\]]{0,80})\]/g;
const MEDIA_DURATION = /^\[(?:视频|语音|音频|Video|Audio)\]\s*\d{1,3}[:：]\d{2}(?:[:：]\d{2})?$/i;
const DATE_WITHOUT_NAME = /^(\d{4}年\d{1,2}月\d{1,2}日)\s*(\d{1,2}:\d{2}(?::\d{2})?)$/;
function header(line) {
  if (MEDIA_DURATION.test(line)) return null;
  const stamp = line.match(DATE_WITHOUT_NAME);
  return stamp ? [line, "", stamp[1] + " " + stamp[2]] : line.match(WECHAT_HEADER_RE);
}

export function parseWeChatChatText(rawText = "") {
  const normalized = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!normalized) {
    return {
      messages: [],
      senders: [],
      mediaMentions: [],
      formatted: "",
      messageCount: 0,
      isStructured: false,
    };
  }

  const lines = normalized.split("\n");
  const nonEmptyLines = lines.map((l) => l.trim()).filter(Boolean);
  let isWeixin4InlineStream = false;
  for (let i = 1; i < nonEmptyLines.length; i += 1) {
    if (WECHAT_CN_DATE_TAIL_RE.test(nonEmptyLines[i - 1]) && WECHAT_CN_DATE_TAIL_RE.test(nonEmptyLines[i])) {
      isWeixin4InlineStream = true;
      break;
    }
  }
  const messages = [];
  const senderSet = new Set();
  const mediaMentions = [];
  let current = null;
  let currentDate = "";

  const pushCurrent = () => {
    if (!current) return;
    const body = current.lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (body) {
      messages.push({
        sender: current.sender,
        time: current.time,
        body,
      });
    } else if (current.sender) {
      // 严禁丢弃微信 4.2 单行带时间戳的消息正文（如「有答题的页面呀 2026年12月9日 17:37」）
      messages.push({
        sender: "",
        time: current.time,
        body: current.sender,
      });
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      if (current && current.lines.length && current.lines[current.lines.length - 1] !== "") {
        current.lines.push("");
      }
      continue;
    }

    const mediaMatches = trimmed.match(WECHAT_MEDIA_TAG_RE);
    if (mediaMatches) {
      for (const tag of mediaMatches) mediaMentions.push(tag);
    }

    if (WECHAT_DATE_SEP_RE.test(trimmed)) {
      currentDate = trimmed.replace(/^[—\-–=_\s]+|[—\-–=_\s]+$/g, "");
      continue;
    }

    const hm = header(trimmed);
    if (hm) {
      let nextNonEmpty = "";
      for (let j = i + 1; j < lines.length; j += 1) {
        const cand = lines[j].trim();
        if (cand) { nextNonEmpty = cand; break; }
      }
      const headText = hm[1].trim();
      const rawTime = hm[2].trim();
      const time = currentDate && !/\d{4}/.test(rawTime) ? `${currentDate} ${rawTime}` : rawTime;
      // A symbol can be a real nickname in a dated, alternating transcript.
      // A pasted one-line stream still treats the same symbol as a message.
      const symbolicName = headText.length <= 12 && !/[\p{L}\p{N}]/u.test(headText)
        && /^\d{4}年/.test(rawTime) && !isWeixin4InlineStream;
      const looksLikeInlineMsg = !nextNonEmpty
        || (isWeixin4InlineStream && WECHAT_CN_DATE_TAIL_RE.test(trimmed))
        || header(nextNonEmpty)
        || WECHAT_DATE_SEP_RE.test(nextNonEmpty)
        || WECHAT_NON_BODY_NEXT_RE.test(nextNonEmpty)
        || WECHAT_NON_BODY_NEXT_RE.test(headText)
        || (!symbolicName && (!/[\p{L}\p{N}]/u.test(headText) || /[，。！？?!,]/.test(headText)))
        || headText.length > 18;
      pushCurrent();
      if (!headText) {
        current = { sender: "", time, lines: [] };
      } else if (looksLikeInlineMsg) {
        messages.push({ sender: "", time, body: headText });
      } else {
        senderSet.add(headText);
        current = { sender: headText, time, lines: [] };
      }
      continue;
    }

    const cm = trimmed.match(WECHAT_COLON_HEADER_RE);
    if (cm && cm[1].length <= 24 && !/^(?:时间|地点|主题|要求|备注|说明|附件|链接|总结|结论|引用|方式[一二三四五\d])$/.test(cm[1].trim())) {
      pushCurrent();
      const sender = cm[1].trim();
      senderSet.add(sender);
      current = { sender, time: currentDate, lines: [] };
      continue;
    }

    if (!current) {
      current = { sender: "", time: "", lines: [trimmed] };
    } else {
      current.lines.push(trimmed);
    }
  }
  pushCurrent();

  const structuredMessages = messages.filter((m) => m.sender);
  const timedInlineCount = messages.filter((m) => !m.sender && m.time).length;
  const isStructured = structuredMessages.length >= 2 || (structuredMessages.length === 1 && Boolean(structuredMessages[0].time));

  const formatted = isStructured
    ? messages.map((m) => {
      if (!m.sender) return m.time ? `（${m.time}）${m.body}` : m.body;
      const head = m.time ? `**${m.sender}**（${m.time}）` : `**${m.sender}**`;
      return m.body.includes("\n")
        ? `${head}：\n${m.body}`
        : `${head}：${m.body}`;
    }).join("\n\n")
    : (timedInlineCount >= 2
      ? messages.map((m) => (m.time ? `（${m.time}）${m.body}` : m.body)).join("\n")
      : normalized.replace(/\n{3,}/g, "\n\n"));

  return {
    messages,
    senders: [...senderSet],
    mediaMentions,
    formatted,
    messageCount: isStructured ? structuredMessages.length + timedInlineCount
      : timedInlineCount ? messages.length : nonEmptyLines.length,
    isStructured: isStructured || timedInlineCount >= 2,
  };
}
