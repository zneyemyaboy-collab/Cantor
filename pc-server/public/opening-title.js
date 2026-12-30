// Local extractive naming. No model, network, or extra transcript.
let wordsOfTitle;
const intentGroups = [
  ["排查", /排查|查清|诊断|找出.{0,5}原因|(?<![检排核复])查一下|\bdebug\b/i],
  ["修复", /修复|修好|解决|修一下|修正|\bfix(?:ing)?\b/i],
  [
    "对比",
    /比较(?!值得|一下再|轻|常|难|好|大|小|慢|多|少|卡|流畅)|区别|有何不同|有什么不同|对比|差异|\b(?:vs|compare)\b/i,
  ],
  ["翻译", /翻译|译成|翻成|\btranslate\b/i],
  ["命名", /命名|起名|取名|取.{0,7}名字/],
  ["改版", /重新设计|新设计|换肤|换皮肤|改版|重做|\bredesign\b/i],
  ["优化", /优化|更流畅|更快|丝滑|提高|改善|改进|提速|\boptimi[sz]e\b/i],
  ["整理", /整理|汇总|梳理|\borganize\b/i],
  ["总结", /总结|概括|归纳|摘要|\bsummari[sz]e\b/i],
  ["设计", /设计|绘制|画一(?:张|幅|个)?|\bdesign\b/i],
  ["分析", /分析|解读|研究|\banaly[sz]e\b/i],
  ["评审", /评审|审查|审计|\breview\b/i],
  ["测试", /测试|验收|复测|验证|\btest\b/i],
  ["配置", /配置|设置|安装|搭建|\b(?:configure|setup|install)\b/i],
  ["检查", /检查|核对|校对|复核|看看|\bcheck\b/i],
  ["开发", /实现|新建|编写|开发|添加|新增|\b(?:add|build|implement)\b/i],
  ["制作", /制作|做一|生成|写一(?:封|个|篇|份)?|\bcreate\b/i],
  ["更新", /更新|升级|修改|改成|调整|\bupdate\b/i],
  ["说明", /怎么|如何|是什么|解释|告诉我|介绍|为什么|\b(?:why|explain|how)\b/i],
];
const stopTitleWords = new Set(
  "希望 需要 想要 麻烦 帮助 一下 看看 感觉 觉得 发现 然后 现在 这里 首先 其实 就是 这个 那个 我们 你们 自己 给我 把它 一个 一点 这种 一些 那样 怎么样 怎么 能否 能不能 直接 顺便 不要 不用 不能 按照 针对 下面 以下 以上 操作 完成 任务 要求 根据 以及 此外 目前 问题 功能 正在 可以 之后 之前 当前 相关 详细 事情 重点 还有 简单 继续 开始 看下 请问 你的 我的 先给 想让 打算 很多 所有 请帮 具体 有个 一直 突然 本次 资料 这组 几款 原因 导致 这么 非常 真的 最近 到底 帮忙 一张 一份 原来 怎么回事 hello hi please would could can you for and the that after from with want need my this is to help about how on me why when of a an in as your do just us by it get into".split(
    /\s+/,
  ),
);
const titleUnits = (v) => Array.from(v).reduce((sum, ch) => sum + (/^[\x20-\x7e]$/.test(ch) ? 0.5 : 1), 0);
function cleanTitleMaterial(value) {
  const src = String(value || "").slice(0, 8192);
  return (src.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i)?.[1] || src)
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, " ")
    .replace(
      /<(environment_context|system-reminder|skills_instructions|INSTRUCTIONS|ADDITIONAL_METADATA|task-notification)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(/<[^>\n]{0,450}>|\[(?:图片|附件|image\b|file\b)[^\]\n]*\]/gi, " ")
    .replace(
      /(?:\b(?:password|token|(?:api[_-]?)?key|secret|bearer)\b|密码|私钥|令牌|密钥|验证码)\s*(?:是|为|[:=：])?\s*[^\s，；。]+/gi,
      " ",
    )
    .replace(
      /(?:https?|file):\/\/[^\s，。]+|(?:[a-z]:[\\\/]|\/(?:home|Users|mnt|tmp)\/)[^\s，。]+|[\w.+-]+@[\w.-]+|\b[\w.-]{25,}\b|\d{7,}/gi,
      " ",
    )
    .replace(/^\s*\/(?:goal|plan|review)\s+/i, "")
    .replace(/\[[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\]/g, " ")
    .replace(/[~#>*_\x60]+/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}
function titleClause(chunk, index) {
  const v = chunk
    .replace(
      /^(?:(?:你好|您好|麻烦|帮忙|请帮|帮我|请问|我需要|你帮我|请你|我想|我希望|能不能|可不可以|我发现|我觉得|先给我|你能|再帮我|请|想要|需要|希望|你|我|再|给|把|让|就|将|对(?!(?:比|话|象))|从|帮|先|想|要|还|另外|此外|这个|那个|一下|一个)\s*)+/,
      "",
    )
    .trim();
  const act = intentGroups.find(([, re]) => re.test(v));
  const problem =
    /(白屏|闪退|卡顿|卡死|转圈|这么卡|崩溃|报错|异常|失效|失败|连不上|丢失|断线|超时|打不开|不显示|不稳定|断连|error|bug|crash)/i.test(
      v,
    );
  const score =
    (act ? 6 : 0) +
    (/设置|配置/.test(v) ? -1.5 : 0) +
    (act?.[0] === "命名" ? 2 : 0) +
    (problem ? 5 : 0) +
    (v.includes("《") ? 4 : 0) +
    Math.min(2, titleUnits(v) / 6) -
    Math.min(index, 9) * 0.55 -
    (/^(?:禁止|不用|不许|不要|避免|例如|比如|要求|最好|可是|但|如果)/.test(v) ? 8 : 0);
  return { v, act, problem, score };
}
function compactSubject(raw, space) {
  const noun = raw
    .replace(/(上传|下载|图片|数据|登录|接口)(后|时)(?=[\u4e00-\u9fff])/g, "$1 ")
    .replace(/(?:的|上)(?=文件|页面)/g, " ")
    .replace(/转圈|这么卡/g, "卡顿")
    .replace(/登录后/g, "登录")
    .replace(/\bWi-Fi\b/gi, "WiFi")
    .replace(/这组|几款|一组|这么|这么多/g, " ")
    .replace(
      /(?:一下|能不能|一个|整[个套]|有点|一份|这个|这些|那[些个]|一段|一篇|两版|两份|两套|一版|一张|三版|一款|我们|你们|自己|一点|帮忙|给我|具体|现在|当前|目前|看看|怎么|如何|可以|需要|关于|到底|有没有|一直|出现|为什么|有关|存在|的问题|的原因|的情况|的现象|之后|后的|上的|下的|中的|里的|这段|这份|这次|根据|是否|所有)/g,
      " ",
    )
    .replace(/登录后/g, "登录")
    .replace(/页面(?=白屏|卡顿|闪退)/g, "")
    .replace(/[\s"“”《》()（）【】·-]+/g, " ")
    .trim();
  if (wordsOfTitle === undefined)
    wordsOfTitle = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
  const words = wordsOfTitle
    ? Array.from(wordsOfTitle.segment(noun))
        .filter((x) => x.isWordLike)
        .map((x) => x.segment)
    : noun.match(/[a-z0-9]+|[\u4e00-\u9fff]{1,3}/gi) || [];
  const useful = words.filter(
    (w) =>
      !stopTitleWords.has(w.toLowerCase()) &&
      !/^(?:[我你是给再去这那了的过请来想呢吗把让和有帮为地它要能将先就也都还较到被并及后做写成]|几个|一套|以下|一张|\d+)$/.test(
        w,
      ) &&
      titleUnits(w) <= 11,
  );
  const selected = [];
  const join = (items) =>
    items
      .join(" ")
      .replace(/([^a-z0-9]) | (?=[^a-z0-9])/gi, "$1")
      .trim();
  for (const w of useful) {
    if (selected.includes(w)) continue;
    if (titleUnits(join([...selected, w])) <= space) selected.push(w);
  }
  const tail = useful.at(-1) || "";
  if (
    tail &&
    !selected.includes(tail) &&
    /白屏|卡顿|闪退|崩溃|报告|教案|课件|故障|异常|方案|错误|测试/i.test(tail)
  ) {
    while (selected.length > 1 && titleUnits(join([...selected, tail])) > space) selected.pop();
    if (titleUnits(join([...selected, tail])) <= space) selected.push(tail);
  }
  return join(selected);
}
export function makeTitle(value, { images = false } = {}) {
  const input = String(value || "").split(/\n(?:\[附件\]|\[电脑微信采集|\[文件\]|\[图片\])/)[0];
  const text = cleanTitleMaterial(input);
  if (/^请查看我上传的(?:附件|图片)。?$/.test(text)) return images ? "图片解读" : "附件查看";
  if (
    !text ||
    /^(?:你好|在吗|您好|hi|hey|hello|谢谢|好|好的|嗯|继续|可以|[^\p{L}\p{N}])[\s!！。…?？]*$/iu.test(text)
  )
    return images ? "图片解读" : "";
  const chunks = text
    .split(/[\n，,。！？!?：:；;]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 64);
  const chosen = text.match(/[《「“]([^《》「」“”\n]{2,18})[》」”]/u)?.[1] || "";
  if (!chunks.length) return images ? "图片解读" : "";
  let { v, act, problem } = chunks.map(titleClause).sort((x, y) => y.score - x.score)[0];
  let what = act?.[0] || "";
  if (problem && (!what || /检查|说明|分析/.test(what))) what = "排查";
  let noun;
  if (what === "命名" && /会话|对话|聊天/.test(text)) noun = "会话自动";
  else if (what === "改版" && /界面|前端|UI|皮肤/i.test(text))
    noun = /动效|交互|动画/.test(text) ? "界面与动效" : "界面";
  else if (what === "优化" && /状态.{0,6}切换|切换.{0,6}状态/.test(text)) noun = "状态切换";
  else if (what === "整理" && /整理成/.test(v)) {
    const [source, out] = v.split("整理成");
    const base = compactSubject(out, 9);
    noun = titleUnits(base) < 3 ? compactSubject(source, 6) + base : base;
  } else if (what === "翻译" && /(?:译成|翻成)/.test(v)) {
    const langs = v.match(/(?:法语|英语|中文|英文|汉语|日语|俄语|韩语|德语|西班牙语)/g);
    noun =
      langs?.length > 1
        ? langs[0] + "转" + langs.at(-1)
        : compactSubject(v.replace(/(?:翻译成|翻成|译成)/, " "), 9);
  } else if (chosen && titleUnits(chosen) <= 9) {
    const type = ["教学设计", "教案", "课件", "PPT", "封面", "视频", "海报", "读后感", "简报", "报告"].find(
      (x) => text.toUpperCase().includes(x) && !chosen.includes(x),
    );
    noun = chosen + (type || "");
    if (type && /说明|制作|开发/.test(what)) what = "";
  } else noun = compactSubject(act ? v.replace(act[1], " ") : v, 12 - titleUnits(what));
  noun = noun
    .replace(
      /(?:之后|问题|一下|的|和|与|及|或|如何|怎么|进行|一个|生成|变成|情况|原因|好吗|麻烦|请问|的是|的时候)$/,
      "",
    )
    .trim();
  if (!noun && images) noun = "图片";
  if (!noun || /^(?:继续|你好|谢谢|导致|没事|看看|原因|这次|一下)$/.test(noun)) return "";
  if (noun.endsWith(what) || noun.startsWith(what)) what = "";
  if (/^[a-z][a-z0-9 ]+$/i.test(noun) && what) what = " " + what;
  if (/感谢信|邀请函|申请书|发言稿|请假条/.test(noun) && what === "制作") what = "撰写";
  if (/(?:论文|文献|资料|资源)/.test(v) && /查找|帮我找|值得|推荐|有哪些|有没有/.test(text)) {
    const subject = compactSubject(v.replace(/.*?(?:值得学习的|推荐一些|有没有|查找)/, ""), 9);
    if (subject) noun = subject;
    what = "检索";
  }
  const title = (noun + what).trim();
  return titleUnits(title) > 14 || titleUnits(title) < 2 ? "" : title;
}
// During an in-place upgrade the static files can be newer than the live host.
// Use the existing guarded rename API only for a first creation on that host.
// It checks agentAutoTitle and user/domain locks again at the point of writing.
// Never fetch conversations, retry a creation or edit another thread on failure.
export async function nameCreatedThread(post, created, text, images = false) {
  const t = created?.thread;
  if (
    !t?.id ||
    t.internal ||
    t.customName ||
    t.titleLocked ||
    t.titleState !== "none" ||
    t.openingTitleHandled ||
    /^【[^】]*[｜|][^】]*[｜|]/.test(t.name || t.title || "")
  )
    return;
  try {
    const title = makeTitle(text, { images });
    if (!title || title === t.title || title === t.name) return;
    await post("api/thread/name", { threadId: t.id, name: title, source: "agent", action: "set" });
  } catch {
    /* Metadata is optional; the task has already started. */
  }
}

// A local suggestion. This hint never changes the prompt sent to a provider.
export function bindTitleHint(input, hint, enabled = () => true) {
  if (!input || !hint) return;
  let timer;
  const update = () => {
    clearTimeout(timer);
    const value = input.value.trim();
    if (!value || !enabled()) {
      hint.hidden = true;
      hint.textContent = "";
      return;
    }
    timer = setTimeout(() => {
      if (!input.isConnected || input.value.trim() !== value || !enabled()) return;
      try {
        const title = makeTitle(value);
        hint.hidden = !title;
        hint.textContent = title ? "会话短名　" + title : "";
      } catch {
        hint.hidden = true;
      }
    }, 160);
  };
  input.addEventListener("input", update);
  input.addEventListener("focus", update);
  return update;
}
