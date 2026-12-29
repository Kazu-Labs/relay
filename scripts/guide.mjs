import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const pages = [
  ["field-guide", "Start here"],
  ["mac-wizard", "Mac setup"],
  ["modes", "Running remotely"],
  ["conversations", "Chats & imports"],
  ["workflows", "Project workflows"],
  ["controls", "Dashboard"],
  ["execution", "Sandbox & tests"],
  ["integrations", "Integrations"],
  ["setup", "CLI setup"],
  ["architecture", "Architecture"],
  ["pilot", "Pilot & support"],
  ["release", "Release checklist"],
  ["provider-review", "Provider rules"],
  ["notices", "Dependency notices"],
];
const esc = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
function inline(text, id) {
  return esc(text).replace(
    /`([^`]+)`|\*\*([^*]+)\*\*|!?\[([^\]]+)\]\(([^)]+)\)/g,
    (_, code, strong, label, path) => {
      if (code) return `<code>${code}</code>`;
      if (strong) return `<strong>${strong}</strong>`;
      const [route, anchor] = path.split("#");
      const target = route ? route.replace(/\.md$/, "") : id;
      if (pages.some(([p]) => p === target))
        return `<a href="#${target}${anchor ? `/${anchor}` : ""}">${label}</a>`;
      if (/^https:\/\//.test(path))
        return `<a rel="noopener noreferrer" href="${path}">${label} ↗</a>`;
      return label;
    },
  );
}
function render(id) {
  const lines = readFileSync(`docs/${id}.md`, "utf8").split(/\r?\n/);
  const html = [];
  let list = "",
    section = "",
    fence = false;
  const close = () => {
    if (list) html.push(`</${list}>`);
    list = "";
  };
  for (const line of lines) {
    if (line.startsWith("```")) {
      close();
      html.push(fence ? "</code></pre>" : "<pre><code>");
      fence = !fence;
      continue;
    }
    if (fence) {
      html.push(esc(line));
      continue;
    }
    const heading = /^(#{1,4})\s+(.+)/.exec(line);
    const item = /^ *(?:([-*])|\d+\.) (.+)$/.exec(line);
    const table = /^\|(.+)\|\s*$/.exec(line);
    const type = item ? (item[1] ? "ul" : "ol") : table ? "table" : "";
    if (type !== list) {
      close();
      if (type) html.push(`<${type}>`);
      list = type;
    }
    if (heading) {
      const [, level, title] = heading;
      if (level.length <= 2) {
        if (section) html.push("</section>");
        section = level.length === 1 ? id : `${id}/${slug(title)}`;
        html.push(`<section id="${section}" data-page="${id}">`);
      }
      html.push(`<h${level.length}>${inline(title, id)}</h${level.length}>`);
    } else if (item) html.push(`<li>${inline(item[2], id)}</li>`);
    else if (table) {
      if (/^[\s|:-]+$/.test(line)) continue;
      const tag = html.at(-1) === "<table>" ? "th" : "td";
      html.push(
        `<tr>${table[1]
          .split("|")
          .map((cell) => `<${tag}>${inline(cell.trim(), id)}</${tag}>`)
          .join("")}</tr>`,
      );
    } else if (line.trim()) html.push(`<p>${inline(line, id)}</p>`);
  }
  close();
  if (section) html.push("</section>");
  return html.join("\n");
}
const logo = readFileSync("ui/mark.svg", "base64");
const links = pages.map(([id, name]) => `<a href="#${id}">${esc(name)}</a>`).join("");
const template = readFileSync("ui/guide.html", "utf8")
  .replaceAll("LOGO_DATA", logo)
  .replace("GUIDE_LINKS", links)
  .replace("GUIDE_CONTENT", () => pages.map(([id]) => render(id)).join(""));
mkdirSync("dist", { recursive: true });
writeFileSync("dist/Relay-guide.html", template);
console.log(`Built searchable guide with ${pages.length} chapters`);
