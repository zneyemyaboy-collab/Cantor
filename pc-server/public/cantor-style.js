import { ACCENTS, defaultAccent, inkFor, validHex, applyAccent } from "./cantor-colors.js?v=c28aa9eb1c64";
import { drawGlyph, symbols } from "./cantor-glyphs.js?v=ad7dcfabf77e";
import { shapeIds, createRotation, still } from "./cantor-activity.js?v=4b42406702d0";
import { todayDecor, winterEdge } from "./cantor-season.js?v=5a2cd80f0a77";

export const SKIN_KEY = "ar-skin-v1";
const MOTION_KEY = "cantor-motion-v1";
const seasonNames = ["春 · 轻瓣", "夏 · 新叶", "秋 · 金叶", "冬 · 薄雪", "春节", "中秋", "圣诞", "无装饰"];
const mark =
  '<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="2.6"><path d="m4 12 5 5 11-11"/></svg>';
export const graphiteLogo =
  '<svg class="graphite-mark" viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M30 19.5A12.8 12.8 0 1 1 23.8 6.6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M8.4 14C-1 24 .2 30 7 28.7c7.1-1.3 16.3-7.5 22-16.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M29.5 1q.6 5.5 5.7 6.4-5.1.6-5.7 6.5Q28.7 8 23.8 7.4 29 6.4 29.5 1" fill="currentColor"/></svg>';

function readRecord(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
function motionOptions() {
  const saved = readRecord(MOTION_KEY);
  return {
    ids: shapeIds(saved.ids),
    season: Number.isInteger(saved.season) && seasonNames[saved.season] ? saved.season : -1,
    reduced: saved.reduced === true,
  };
}

export function createStylePanel({ indicator, getSkin, setAccent, onStoreError, onExternalAccent }) {
  const root = document.documentElement;
  const grid = document.getElementById("skinAccentGrid");
  const name = document.getElementById("skinAccentName");
  const extra = document.getElementById("cantorPersonal");
  let options = motionOptions(),
    lastSeason = "",
    palette = 0;
  let sample = 0,
    previewFrame = 0,
    lastFrame = -Infinity,
    visible = false;
  const samples = createRotation(options.ids);
  const dark = () => root.dataset.theme === "dark";
  const system = matchMedia("(prefers-reduced-motion: reduce)");
  const previewText = ["思考中", "查看文件", "校对标题", "生成预览", "整理回复", "核对结果"];
  grid.innerHTML = ACCENTS.map(
    (p) =>
      '<button type="button" data-skin-accent="' +
      p.id +
      '" title="' +
      p.label +
      '" aria-pressed="false" aria-label="' +
      p.label +
      '" class="swatch-btn"><span class="swatch-dot">' +
      mark +
      "</span><span>" +
      p.label +
      "</span></button>",
  ).join("");
  const custom = document.createElement("div");
  custom.className = "cc-custom";
  custom.innerHTML =
    '<label><input aria-label="选择自定义强调色" type="color" id="skinCustomAccentInput"><span>自定义</span></label><input id="ccHex" type="text" aria-label="六位十六进制色值" maxlength="7" spellcheck="false" autocomplete="off" placeholder="#F5AB7C"><button type="button" id="ccUseColor">应用</button>';
  grid.after(custom);
  const colorInput = custom.querySelector("#skinCustomAccentInput"),
    hexInput = custom.querySelector("#ccHex");
  const swatches = [...grid.querySelectorAll("[data-skin-accent]")];
  const swatchIndex = new Map(ACCENTS.map((p) => [p.id, p]));
  extra.innerHTML =
    '<details class="cc-shape-settings"><summary><span>思考动效</span><small></small></summary>' +
    "<p>点图案试播，勾选参与轮换的款式。同一轮任务保持一个图案。</p>" +
    '<div class="cc-mini-preview"><canvas width="48" height="48" aria-hidden="true"></canvas><span></span><button type="button" data-cc-next>试下一轮</button></div>' +
    '<div class="cc-glyphs">' +
    symbols
      .map(
        (label, id) =>
          '<div><button type="button" data-cc-view="' +
          id +
          '" aria-pressed="false"><canvas data-px="50" width="64" height="64" aria-hidden="true"></canvas>' +
          label +
          "</button>" +
          '<label><input type="checkbox" data-cc-include="' +
          id +
          '" aria-label="' +
          label +
          '参与轮换"></label></div>',
      )
      .join("") +
    '</div><p role="status" class="cc-pool-note"></p></details>' +
    '<label class="cc-field">季节装饰<select id="ccSeason" aria-label="季节装饰"><option value="-1">跟随日期</option>' +
    seasonNames.map((label, id) => '<option value="' + id + '">' + label + "</option>").join("") +
    '</select></label><div class="cc-rim-sample cc-edge"><span>输入时收起装饰</span></div>' +
    '<label class="cc-field">减少动态效果<input type="checkbox" id="ccReduce"></label>';
  const details = extra.querySelector("details"),
    season = extra.querySelector("#ccSeason"),
    reduce = extra.querySelector("#ccReduce");
  const buttons = [...extra.querySelectorAll("[data-cc-view]")],
    checks = [...extra.querySelectorAll("[data-cc-include]")];
  const preview = extra.querySelector(".cc-mini-preview canvas");
  const canvases = buttons.map((b) => b.querySelector("canvas"));
  const note = extra.querySelector(".cc-pool-note");
  const heading = extra.querySelector("summary small");
  const tip = extra.querySelector(".cc-mini-preview span");
  function draw(t) {
    drawGlyph(preview, t, sample);
    canvases.forEach((el, id) => drawGlyph(el, t, id));
  }
  function animate(t) {
    previewFrame = 0;
    if (!visible || !details.open || document.hidden) return;
    if (t - lastFrame >= 32 || still()) {
      draw(still() ? 835 : t);
      lastFrame = t;
    }
    if (!still()) previewFrame = requestAnimationFrame(animate);
  }
  function previewChanged() {
    if (previewFrame) cancelAnimationFrame(previewFrame);
    previewFrame = 0;
    lastFrame = -Infinity;
    if (visible && details.open && !document.hidden) previewFrame = requestAnimationFrame(animate);
  }
  function updatePreview() {
    const n = options.ids.length;
    heading.textContent = n === 1 ? "固定 · " + symbols[options.ids[0]] : "随机轮换 · " + n + " 款";
    tip.textContent = symbols[sample] + " · " + previewText[sample];
    checks.forEach((el, id) => {
      el.checked = options.ids.includes(id);
    });
    buttons.forEach((el, id) => el.setAttribute("aria-pressed", String(sample === id)));
    note.textContent = n === 1 ? "仅保留了一款，将固定使用。" : "轮完已选款式，再打乱顺序。";
    previewChanged();
  }
  function decorate(force = false) {
    const selected = options.season === -1 ? todayDecor() : options.season;
    const key = String(selected) + ":" + dark();
    if (!force && key === lastSeason) return;
    lastSeason = key;
    for (const el of document.querySelectorAll(".cc-edge,.cantor-brand")) {
      const mini = el.classList.contains("cantor-brand");
      el.querySelector(":scope > .micro-edge")?.remove();
      if (selected !== 7) el.insertAdjacentHTML("beforeend", winterEdge(selected, dark() ? 0 : 1, mini));
    }
    season.querySelector('option[value="-1"]').textContent = "跟随日期 · " + seasonNames[todayDecor()];
  }
  function syncMotion() {
    root.dataset.motion = options.reduced || system.matches ? "reduce" : "normal";
    season.value = String(options.season);
    reduce.checked = options.reduced || system.matches;
    reduce.disabled = system.matches;
    reduce.title = system.matches ? "正在跟随系统的减少动态效果" : "";
    indicator.setShapes(options.ids);
    samples.set(options.ids);
    if (!options.ids.includes(sample)) sample = options.ids[0];
    updatePreview();
    decorate();
  }
  function saveMotion() {
    syncMotion();
    try {
      localStorage.setItem(MOTION_KEY, JSON.stringify(options));
    } catch {
      onStoreError?.();
    }
  }
  function refresh() {
    const skin = getSkin();
    const preset = swatchIndex.get(skin.accent) || swatchIndex.get(defaultAccent);
    const customActive = skin.accent === "custom" && validHex(skin.customAccent);
    const col = customActive ? skin.customAccent : dark() ? preset.dark : preset.light;
    for (const btn of swatches) {
      const p = swatchIndex.get(btn.dataset.skinAccent);
      const tint = dark() ? p.dark : p.light;
      const selected = !customActive && p === preset;
      btn.firstElementChild.style.background = tint;
      btn.firstElementChild.style.color = inkFor(tint);
      btn.setAttribute("aria-pressed", String(selected));
      btn.classList.toggle("is-active", selected);
    }
    name.textContent = customActive ? "自定义" : preset.label;
    const label = document.getElementById("ccPreviewTone");
    if (label) label.textContent = customActive ? col.toUpperCase() : preset.label;
    custom.classList.toggle("is-custom", customActive);
    if (colorInput.value.toLowerCase() !== col.toLowerCase()) colorInput.value = col;
    if (document.activeElement !== hexInput) hexInput.value = col.toUpperCase();
    hexInput.removeAttribute("aria-invalid");
    root.dataset.paletteRevision = String(++palette);
    decorate(true);
    previewChanged();
    indicator.wake();
  }
  grid.addEventListener("click", (event) => {
    const key = event.target.closest("[data-skin-accent]")?.dataset.skinAccent;
    if (!swatchIndex.has(key)) return;
    setAccent(key);
    refresh();
  });
  function pickColor() {
    if (getSkin().accent === "custom" && getSkin().customAccent === colorInput.value) return;
    setAccent("custom", colorInput.value);
    refresh();
  }
  colorInput.addEventListener("input", pickColor);
  colorInput.addEventListener("change", pickColor);
  function applyHex() {
    const col = "#" + hexInput.value.trim().replace(/^#/, "");
    if (!validHex(col)) {
      hexInput.setAttribute("aria-invalid", "true");
      hexInput.focus();
      return;
    }
    hexInput.value = col.toUpperCase();
    setAccent("custom", col);
    refresh();
  }
  custom.querySelector("#ccUseColor").onclick = applyHex;
  hexInput.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      applyHex();
    }
  };
  hexInput.oninput = () => hexInput.removeAttribute("aria-invalid");
  season.onchange = () => {
    options.season = Number(season.value);
    saveMotion();
  };
  reduce.onchange = () => {
    options.reduced = reduce.checked;
    saveMotion();
  };
  extra.querySelector("[data-cc-next]").onclick = () => {
    sample = samples.next();
    updatePreview();
  };
  buttons.forEach(
    (el, id) =>
      (el.onclick = () => {
        sample = id;
        updatePreview();
      }),
  );
  checks.forEach(
    (el, id) =>
      (el.onchange = () => {
        const ids = checks.flatMap((cb, i) => (cb.checked ? [i] : []));
        if (!ids.length) {
          el.checked = true;
          note.textContent = "至少留一款。请先勾选另一款。";
          return;
        }
        options.ids = ids;
        if (el.checked) sample = id;
        saveMotion();
      }),
  );
  details.ontoggle = previewChanged;
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      previewChanged();
    });
    observer.observe(details);
  } else visible = true;
  system.addEventListener?.("change", syncMotion);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) decorate();
    previewChanged();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === MOTION_KEY) {
      options = motionOptions();
      syncMotion();
    }
    if (e.key === SKIN_KEY) {
      onExternalAccent?.(readRecord(SKIN_KEY));
      refresh();
    }
  });
  syncMotion();
  refresh();
  return {
    refresh,
    openShapes() {
      details.open = true;
      requestAnimationFrame(() =>
        details.scrollIntoView({ block: "nearest", behavior: still() ? "instant" : "smooth" }),
      );
    },
  };
}

export function bindDesktopStyle(indicator) {
  const dialog = document.getElementById("cantorStyleDialog");
  let skin = readRecord(SKIN_KEY);
  const root = document.documentElement;
  function apply() {
    const dark = root.dataset.theme === "dark";
    applyAccent(root, skin, dark, dark ? "#18191b" : "#f8f9fa", dark ? "#282a2d" : "#ffffff");
  }
  function error() {
    dialog.querySelector("[role=status].cc-storage").textContent = "本机未能保存配色，本次预览仍有效。";
  }
  apply();
  const panel = createStylePanel({
    indicator,
    getSkin: () => skin,
    onStoreError: error,
    setAccent(accent, hex) {
      skin = { ...readRecord(SKIN_KEY), accent, ...(hex ? { customAccent: hex } : {}) };
      apply();
      try {
        localStorage.setItem(SKIN_KEY, JSON.stringify(skin));
      } catch {
        error();
      }
    },
    onExternalAccent(value) {
      skin = value;
      apply();
    },
  });
  const show = () => {
    if (!dialog.open) dialog.showModal();
    panel.refresh();
  };
  document.getElementById("appearanceBtn").onclick = show;
  document.getElementById("ccStylesDone").onclick = () => dialog.close();
  document.getElementById("ccDesktopActivity").onclick = () => {
    show();
    panel.openShapes();
  };
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  return () => {
    apply();
    panel.refresh();
  };
}
