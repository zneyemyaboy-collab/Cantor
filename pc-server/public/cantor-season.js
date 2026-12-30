// Gregorian days belong to the viewer's local calendar, even abroad. The
// 2026/27 lunar landmarks are checked against the HKO conversion tables.
export function todayDecor(at = new Date()) {
  const y = at.getFullYear(),
    m = at.getMonth() + 1,
    d = at.getDate(),
    today = m * 100 + d;
  if (today === 1225) return 6;
  const notable = { 2026: [217, 925], 2027: [206, 915] }[y];
  if (notable) {
    if (today === notable[0]) return 4;
    if (today === notable[1]) return 5;
  } else
    try {
      const cn = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
        month: "numeric",
        day: "numeric",
        timeZone: "Asia/Shanghai",
      });
      if (cn.resolvedOptions().calendar === "chinese") {
        const parts = Object.fromEntries(
          cn.formatToParts(new Date(Date.UTC(y, m - 1, d, 4))).map((it) => [it.type, it.value]),
        );
        if (parts.month === "1" && parts.day === "1") return 4;
        if (parts.month === "8" && parts.day === "15") return 5;
      }
    } catch {}
  return m >= 3 && m <= 5 ? 0 : m >= 6 && m <= 8 ? 1 : m >= 9 && m <= 11 ? 2 : 3;
}

// One small edge treatment. It never owns a row or a pointer target.
export function winterEdge(n, k, mini = false) {
  if (n === 7) return "";
  const snow = n === 3 || n === 6,
    shade = ["#c7d7e7", "#adbfcc", "#afc9e5"][k];
  let art = snow
    ? '<svg viewBox="0 0 78 21" focusable="false" aria-hidden="true"><path d="M0 16Q4 15 8 15.3T19 15Q22 14.8 24 13.8T30 13.7Q34 14.8 39 14.5T46 13Q50 10.9 55 12.5T65 14Q72 14 78 16Q66 17.3 53 16.6L43 17.6 34 16.6 24 17.3 10 16.5Z" fill="' +
      shade +
      '" opacity=".76"/><path d="M3 15.7Q10 14.5 14 14.7T24 13.5Q26 12.5 31 13.6T43 13.3Q49 10 54 11.8T67 13.8Q71 13.7 76 15.8C62 15.7 63 16.9 48 15.6S35 16 25 15.6Q8 16.2 3 15.7" fill="' +
      (k === 0 ? "#f0f7ff" : "#e4f1ff") +
      '"/><path d="M48.5 11.7q2.8-1.2 6 .5m-32 1.6q3-1.3 5.4-.86" fill="none" stroke="white" stroke-width=".85" stroke-linecap="round"/>' +
      (n === 6
        ? '<path d="m54 12 4-4h2l-3 4m-3 0-2-5-1 1 1 4" fill="#749783"/><circle cx="53" cy="12" r="1.7" fill="#c55246"/><circle cx="56" cy="12.7" r="1.2" fill="#dd7660"/>'
        : "") +
      "</svg>"
    : "";
  if (!snow) {
    art =
      '<svg viewBox="0 0 78 21" aria-hidden="true">' +
      [
        '<path d="M31 16q6-6 14-6-3 6-14 6m8-1q8-1 10-6 1 7-10 6" fill="#DCA2AA"/><path d="M53 13q3-5 7-4-1 5-7 4" fill="#DEA7AF"/>',
        '<path d="M34 16q6-7 16-5-7 7-16 5" fill="#5aab91"/><circle cx="52" cy="14" r="1.8" fill="#93cfc9"/><circle cx="52" cy="13.6" r=".65" fill="white"/>',
        '<path d="M29 16q11-8 20-6-2 7-20 6" fill="#d99849"/><path d="m29 16 15-4" stroke="#a86a3c" stroke-width=".75"/><path d="m48 12 5 2-6 1" fill="#e7ba71"/>',
        "",
        '<path d="M23 16h29" stroke="#d99579" opacity=".65"/><path d="m34 15 4-4 4 4m0 0 4-4 4 4" fill="#c7604e"/><circle cx="41.9" cy="10" r="1.5" fill="#e3b673"/>',
        '<circle cx="43" cy="11" r="5" fill="#e4ba69"/><path d="M27 15h16q4-1 1-2m4 2h9" stroke="#ac9a78" stroke-width="1" fill="none" stroke-linecap="round"/>',
      ][n] +
      "</svg>";
  }
  return (
    '<span aria-hidden="true" class="micro-edge m' +
    k +
    (mini ? " tiny" : "") +
    (snow ? " snow" : "") +
    '">' +
    art +
    (snow && !mini ? "<i></i><i></i><i></i><i></i>" : "") +
    "</span>"
  );
}
