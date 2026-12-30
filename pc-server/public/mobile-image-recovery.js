// Only change our own thumbnail URLs. In particular, never rewrite a signed
// URL, embedded image, raw file or a URL from another relay instance.
export function smallerPreview(src, endpoint, attempt) {
  try {
    const url = new URL(src, endpoint);
    if (url.origin !== endpoint.origin || url.pathname !== endpoint.pathname ||
        url.searchParams.has("raw") || !url.searchParams.get("threadId") || !url.searchParams.get("path")) return "";
    const width = Number(url.searchParams.get("w")) || 1280;
    url.searchParams.set("w", String(Math.min(width, width > 960 && attempt === 1 ? 640 : 360)));
    url.searchParams.set("q", "68");
    url.searchParams.set("retry", String(attempt));
    return url.href;
  } catch { return ""; }
}

export function bindImageRecovery(base) {
  const endpoint = new URL(base + "/api/thread/image", document.baseURI);
  const selector = "img.media-img, img.user-media-thumb, .album-entry img, #lightboxImg";
  const jobs = new WeakMap();
  const offline = new Set();

  function status(img, value = "") {
    const button = img.parentElement;
    if (!button) return;
    if (value) button.dataset.imageStatus = value;
    else delete button.dataset.imageStatus;
  }

  function clear(job) {
    clearTimeout(job.timer);
    clearTimeout(job.notice);
    job.timer = job.notice = null;
    offline.delete(job);
    observer?.unobserve(job.img);
  }

  function current(job) {
    return job.img.isConnected && jobs.get(job.img) === job && job.img.getAttribute("src") === job.src;
  }

  function ready(job) {
    clear(job);
    status(job.img);
    jobs.delete(job.img);
  }

  function request(job, url) {
    clear(job);
    job.src = url;
    job.retrying = false;
    job.img.loading = "eager";
    job.img.src = url;
    arm(job);
  }

  function fail(job) {
    if (!current(job) || job.retrying) return;
    if (job.img.complete && job.img.naturalWidth) return ready(job);
    clear(job);
    job.retrying = true;
    if (navigator.onLine === false) {
      offline.add(job);
      status(job.img, "等待联网");
      return;
    }
    if (job.attempt >= 2) {
      status(job.img, "点按重试");
      return;
    }
    const next = smallerPreview(job.original, endpoint, job.attempt + 1);
    if (!next) return ready(job);
    status(job.img, "正在重试…");
    job.timer = setTimeout(() => {
      if (!current(job)) return;
      if (job.img.complete && job.img.naturalWidth) return ready(job);
      job.attempt++;
      request(job, next);
    }, job.attempt ? 1400 : 360);
  }

  function arm(job) {
    if (!current(job) || job.retrying || job.timer) return;
    if (job.img.complete && job.img.naturalWidth) return ready(job);
    // ArkWeb can leave a newly revealed lazy thumbnail dormant. Do not
    // activate other pages or download originals speculatively.
    job.img.loading = "eager";
    if (!job.attempt) job.notice = setTimeout(() => {
      if (current(job) && !job.img.complete) status(job.img, "加载中…");
    }, 700);
    job.timer = setTimeout(() => fail(job), job.attempt ? 15000 : 10000);
  }

  const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
    for (const entry of entries) {
      const job = jobs.get(entry.target);
      if (job && !entry.target.isConnected) ready(job);
      else if (entry.isIntersecting && job) arm(job);
    }
  }, { rootMargin: "160px 0px" });

  function watch(img) {
    const src = img.getAttribute("src");
    const old = jobs.get(img);
    if (old && old.src === src && img.isConnected) return;
    if (old) ready(old);
    if (!src || !img.isConnected || (img.complete && img.naturalWidth) || !src.includes("/api/thread/image?")) return;
    if (!smallerPreview(src, endpoint, 1)) return;
    const job = { img, original: src, src, attempt: 0 };
    jobs.set(img, job);
    if (img.complete) fail(job);
    else if (observer) observer.observe(img);
    else arm(job);
  }

  function scan(el) {
    if (el.nodeType !== 1) return;
    if (el.matches(selector)) watch(el);
    else if (el.childElementCount) el.querySelectorAll(selector).forEach(watch);
  }
  const changes = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target.matches(selector)) watch(record.target);
      } else {
        record.removedNodes.forEach(scan);
        record.addedNodes.forEach(scan);
      }
    }
  });
  for (const root of document.querySelectorAll("#chatScroll, #mediaLightbox")) {
    changes.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
    root.addEventListener("load", e => {
      const job = jobs.get(e.target);
      if (job && current(job) && e.target.naturalWidth) ready(job);
    }, true);
    root.addEventListener("error", e => {
      const job = jobs.get(e.target);
      if (job && e.target.complete) fail(job);
    }, true);
    root.addEventListener("click", e => {
      const container = e.target.closest("[data-image-status]");
      const job = jobs.get(container?.querySelector("img"));
      if (!job || !current(job)) return;
      // Keep the normal tap-to-open action on a thumbnail. In the viewer,
      // retry in place instead of closing or zooming an empty picture.
      if (job.img.id === "lightboxImg") {
        e.stopPropagation();
        e.preventDefault();
      }
      if (!job.retrying) return;
      job.attempt = 0;
      status(job.img, "加载中…");
      request(job, job.original);
    }, true);
    scan(root);
  }
  window.addEventListener("online", () => {
    for (const job of [...offline]) {
      if (current(job)) request(job, job.original);
      else ready(job);
    }
  });
}
