import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import assets from "../ui/demo/assets.json" with { type: "json" };

const read = (file) => readFileSync(new URL(`../ui/demo/${file}`, import.meta.url));
if (process.argv.includes("--build")) {
  const css = read("demo.css")
    .toString()
    .replace(
      /url\(([\w-]+\.woff2)\)/g,
      (_, file) => `url(data:font/woff2;base64,${read(file).toString("base64")})`,
    );
  const notices = Object.keys(assets)
    .filter((f) => f.endsWith(".txt"))
    .map((file) => read(file).toString())
    .join("\n");
  const html = read("index.html")
    .toString()
    .replace(
      '<link rel="stylesheet" href="demo.css">',
      () => `<style>\n/*\n${notices}\n*/\n${css}</style>`,
    )
    .replace('<script src="demo.js"></script>', () => `<script>\n${read("demo.js")}\n</script>`);
  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/Relay-demo.html", html);
  console.log("Built dist/Relay-demo.html");
} else {
  const port = Number(process.env.PORT || 3000);
  createServer((req, res) => {
    const name = req.url === "/" ? "index.html" : req.url?.slice(1);
    if (!["GET", "HEAD"].includes(req.method) || !Object.hasOwn(assets, name)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      "Content-Type": assets[name],
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; connect-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    });
    res.end(read(name));
  }).listen(port, "0.0.0.0", () => console.log(`Relay static demo on port ${port}`));
}
