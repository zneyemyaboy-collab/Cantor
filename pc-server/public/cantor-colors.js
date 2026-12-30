// The stored id is independent of the theme. Existing profiles keep their six ids.
export const ACCENTS = [
  ["apricot", "杏仁橙", "#A84B1F", "#F5AB7C"],
  ["terracotta", "暖陶橙", "#B94D23", "#F4A179"],
  ["honey", "蜂蜜金", "#96610E", "#EFC367"],
  ["copper", "红铜", "#91482F", "#E88B63"],
  ["cinnamon", "肉桂", "#825542", "#CFA08C"],
  ["vermilion", "朱砂红", "#B43432", "#FF827A"],
  ["berry", "莓果红", "#AF2850", "#F6889F"],
  ["rose", "绯樱粉", "#DB2777", "#F472B6"],
  ["orchid", "兰花紫", "#A32A9E", "#EC92E4"],
  ["iris", "鸢尾紫", "#8536B8", "#D29CF6"],
  ["violet", "星云紫", "#7C3AED", "#A78BFA"],
  ["indigo", "靛青", "#5146B8", "#939CFF"],
  ["denim", "牛仔蓝", "#3B5F8F", "#93B4DC"],
  ["cobalt", "深海蓝", "#2563EB", "#60A5FA"],
  ["azure", "晴空蓝", "#0069B0", "#69C4FF"],
  ["fjord", "峡湾蓝", "#116686", "#65B4D7"],
  ["lagoon", "湖水青", "#00747E", "#62D3DE"],
  ["teal", "松石绿", "#0D9488", "#2DD4BF"],
  ["jade", "翡翠绿", "#047654", "#5DD29F"],
  ["pine", "松针绿", "#286656", "#99C7B0"],
  ["fern", "蕨叶绿", "#437220", "#98CA72"],
  ["olive", "青橄榄", "#69701F", "#C5CE79"],
  ["steel", "钛银灰", "#505F73", "#B3C2D4"],
  ["mono", "极简墨", "#1F1E1C", "#ECEAE4"],
].map(([id, label, light, dark]) => ({ id, label, light, dark }));

export const defaultAccent = "apricot";
export const validHex = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

const channel = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
function luminance(color) {
  function linear(i) {
    const v = channel(color, i) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}
export function ratio(a, b) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function inkFor(fill) {
  if (ratio(fill, "#18191B") >= 4.5) return "#18191B";
  return ratio(fill, "#FFFFFF") >= 4.5 ? "#FFFFFF" : "#000000";
}
function blend(a, b, t) {
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(channel(a, i) * (1 - t) + channel(b, i) * t)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

// Keep custom fills exact. Only the foreground used on neutrals is adjusted.
export function accentFor(skin, dark, backdrop, raised) {
  const preset = ACCENTS.find((p) => p.id === skin?.accent) || ACCENTS[0];
  const custom = skin?.accent === "custom" && validHex(skin.customAccent);
  const fill = custom ? skin.customAccent : dark ? preset.dark : preset.light;
  const text = inkFor(fill);
  const edge = dark ? "#FFFFFF" : "#000000";
  let link = fill;
  for (let i = 1; i <= 32 && (ratio(link, backdrop) < 4.5 || ratio(link, raised) < 4.5); i++)
    link = blend(fill, edge, i / 32);
  return { fill, text, link, label: custom ? "自定义" : preset.label, id: custom ? "custom" : preset.id };
}

export function applyAccent(root, skin, dark, bg, surface) {
  const result = accentFor(skin, dark, bg, surface);
  const { fill, link, text } = result;
  const style = root.style;
  style.setProperty("--accent", fill);
  style.setProperty("--accent-text", text);
  style.setProperty("--accent-ink", link);
  style.setProperty("--send-fill", fill);
  style.setProperty("--send-ink", text);
  style.setProperty("--accent-soft", "color-mix(in srgb," + fill + " " + (dark ? 13 : 10) + "%,transparent)");
  style.setProperty("--accent-ring", "color-mix(in srgb," + link + " 52%,transparent)");
  return result;
}
