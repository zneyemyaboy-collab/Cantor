// Rich content is loaded only for messages that need it. All rendering stays
// on the phone, including when the page is served through an instance prefix.
let mathLibrary;
const mathCache = new Map();
const pending = new WeakSet();
const isCurrent = node => node.isConnected && node.closest(".msg-agent, .file-viewer-md");

function loadMath() {
  if (mathLibrary) return mathLibrary;
  const base = "./vendor/katex-0.19.1/katex.min.";
  const load = (node, attr, path) => new Promise((resolve, reject) => {
    node.onload = resolve;
    node.onerror = () => {
      node.remove();
      reject(new Error("公式资源未加载"));
    };
    node[attr] = base + path;
    document.head.appendChild(node);
  });
  const style = document.createElement("link");
  style.rel = "stylesheet";
  mathLibrary = Promise.all([
    load(style, "href", "css?v=1"),
    load(document.createElement("script"), "src", "js?v=1"),
  ]).then(() => globalThis.katex).catch(err => {
    style.remove();
    mathLibrary = null;
    throw err;
  });
  return mathLibrary;
}

async function renderMath(nodes, onLayout) {
  let engine;
  try { engine = await loadMath(); } catch {}
  let painted = false;
  for (const el of nodes) {
    if (!isCurrent(el)) continue;
    const tex = el.textContent;
    const key = el.dataset.math + ":" + tex;
    try {
      if (!engine || tex.length > 12000) throw new Error();
      let html = mathCache.get(key);
      if (!html) {
        html = engine.renderToString(tex, {
          displayMode: el.dataset.math === "block", throwOnError: true,
          trust: false, strict: "ignore", maxExpand: 500, maxSize: 20,
        });
        if (html.length < 50000) {
          if (mathCache.size >= 96) mathCache.delete(mathCache.keys().next().value);
          mathCache.set(key, html);
        }
      }
      el.innerHTML = html;
      el.dataset.mathState = "ready";
      painted = true;
    } catch {
      // The escaped text remains available if the TeX is unsupported.
      el.dataset.mathState = "error";
    }
  }
  if (painted) onLayout();
}

let diagramEngine;
function runtime(lib) {
  if (!diagramEngine) {
    diagramEngine = {
      initialize(config) {
        lib.initialize({
          ...config,
          securityLevel: "strict",
          htmlLabels: false,
          flowchart: { ...config.flowchart, htmlLabels: false, nodeSpacing: 18, rankSpacing: 29, padding: 9 },
          themeVariables: { ...config.themeVariables, fontSize: "15px" },
        });
      },
      render: (id, code) => lib.render(id, code),
    };
  }
  return diagramEngine;
}

async function drawDiagram(block, onLayout) {
  if (!isCurrent(block) || pending.has(block)) return;
  pending.add(block);
  const stage = block.querySelector("[data-mermaid-stage]");
  const source = block.querySelector("pre");
  const error = block.querySelector("[data-mermaid-error]");
  const zoom = block.querySelector("[data-mermaid-zoom]");
  const toggle = block.querySelector("[data-mermaid-toggle]");
  const theme = document.documentElement.dataset.theme || "dark";
  const raw = source.textContent.trim();
  try {
    // Keep message-provided initialization, external resources and actions
    // out of the webview. The original source remains copyable.
    if (raw.length > 30000 || /%%\s*\{|^---|^\s*click\s|<\s*(?:img|iframe|script|image)\b|!\[[^\]]*\]\(/im.test(raw)) throw new Error();
    const diagrams = await import("./mermaid-renderer.js?v=20261119mermaidzoom");
    if (!isCurrent(block)) return;
    block.querySelector(".code-lang").textContent = diagrams.detectMermaidDiagramLabel(raw) || "图表";
    const lib = await diagrams.loadMermaidLibrary();
    if (!isCurrent(block)) return;
    await diagrams.hydrateMermaidBlocks({ querySelectorAll: () => [block] }, {
      mermaidRuntime: runtime(lib), theme,
    });
    if (!isCurrent(block)) return;
    const svg = stage.querySelector("svg");
    if (!svg) throw new Error();
    const width = svg.viewBox.baseVal.width;
    if (width) stage.style.setProperty("--chart-width", Math.ceil(width) + "px");
    zoom.hidden = stage.hidden;
    zoom.onclick = () => {
      const bigger = stage.classList.toggle("is-zoomed");
      zoom.textContent = bigger ? "适配" : "放大";
      zoom.setAttribute("aria-pressed", String(bigger));
    };
    toggle.onclick = () => {
      const code = source.hidden;
      source.hidden = !code;
      stage.hidden = zoom.hidden = code;
      toggle.textContent = code ? "图表" : "源码";
      toggle.setAttribute("aria-pressed", String(code));
      block.dataset.mermaidView = code ? "source" : "diagram";
    };
  } catch {
    stage.hidden = zoom.hidden = toggle.hidden = true;
    source.hidden = error.hidden = false;
    error.textContent = "图表暂时无法绘制，已保留源码";
    block.dataset.mermaidState = "error";
  } finally {
    pending.delete(block);
    if (isCurrent(block)) {
      if (document.documentElement.dataset.theme !== theme && document.documentElement.dataset.theme) {
        void drawDiagram(block, onLayout);
      } else onLayout();
    }
  }
}

let nearDiagram;
export function hydrateRichContent(root, onLayout) {
  const math = root.querySelectorAll("[data-math]:not([data-math-state])");
  if (math.length) {
    math.forEach(el => { el.dataset.mathState = "loading"; });
    void renderMath(math, onLayout);
  }
  for (const block of root.querySelectorAll("[data-mermaid-block]")) {
    if (block.dataset.mermaidTheme === document.documentElement.dataset.theme) continue;
    if (typeof IntersectionObserver === "undefined") {
      void drawDiagram(block, onLayout);
      continue;
    }
    nearDiagram ||= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.target.isConnected) nearDiagram.unobserve(entry.target);
        else if (entry.isIntersecting) {
          nearDiagram.unobserve(entry.target);
          void drawDiagram(entry.target, onLayout);
        }
      }
    }, { rootMargin: "480px 0px" });
    nearDiagram.observe(block);
  }
}
