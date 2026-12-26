// Developer preview only. No Apple signing or distribution. Use mac:release on macOS for a DMG.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runtime } from "./runtime.mjs";

const arch = process.argv[2];
if (!["arm64", "x64"].includes(arch)) throw Error("Choose arm64 or x64.");
const version = "24.22.3";
const filename = `node-v${version}-darwin-${arch}`;
const hash =
  arch === "arm64"
    ? "ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd"
    : "977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7";
const archive = resolve(process.argv[3] || ".", `${filename}.tar.gz`);
if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== hash)
  throw Error("Unexpected Node distribution. Verify the official SHA256.");
const stage = mkdtempSync(resolve("dist", "preview-"));
try {
  const dir = join(stage, filename);
  execFileSync("tar", ["xzf", archive, "-C", stage]);
  const contents = join(stage, "Relay.app", "Contents");
  const bin = join(contents, "MacOS"),
    resources = join(contents, "Resources");
  mkdirSync(bin, { recursive: true });
  mkdirSync(resources);
  execFileSync(
    "go",
    ["build", "-trimpath", "-ldflags=-s -w", "-o", join(bin, "Relay"), "macos/launcher.go"],
    {
      env: {
        ...process.env,
        GOOS: "darwin",
        GOARCH: arch === "x64" ? "amd64" : "arm64",
        CGO_ENABLED: "0",
      },
    },
  );
  copyFileSync(join(dir, "bin/node"), join(bin, "node"));
  const runtimeDir = join(resources, "runtime");
  runtime(runtimeDir, join(dir, "lib/node_modules/npm"));
  copyFileSync(join(dir, "LICENSE"), join(runtimeDir, "NODE-LICENSE"));
  const { chromium } = await import("../runner/node_modules/playwright-core/index.mjs");
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
  });
  const page = await browser.newPage();
  await page.setContent(`<style>body{margin:0}</style>${readFileSync("ui/mark.svg", "utf8")}`);
  const icons = [];
  for (const [size, key] of [
    [128, "ic07"],
    [256, "ic08"],
    [512, "ic09"],
    [1024, "ic10"],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    const png = await page.screenshot({ omitBackground: true });
    const header = Buffer.alloc(8);
    header.write(key);
    header.writeUInt32BE(png.length + 8, 4);
    icons.push(header, png);
  }
  await browser.close();
  const icon = Buffer.concat([Buffer.alloc(8), ...icons]);
  icon.write("icns");
  icon.writeUInt32BE(icon.length, 4);
  writeFileSync(join(resources, "Relay.icns"), icon);
  writeFileSync(
    join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Relay</string>
<key>CFBundleIconFile</key><string>Relay.icns</string>
<key>CFBundleIdentifier</key><string>dev.kazu.relay.preview</string>
<key>CFBundleName</key><string>Relay</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>7</string>
<key>CFBundleShortVersionString</key><string>0.6.0</string>
<key>LSMinimumSystemVersion</key><string>13.5</string>
<key>LSUIElement</key><true/>
</dict></plist>`,
  );
  const name = `Relay-Mac-${arch === "arm64" ? "Apple-Silicon" : "Intel"}-preview.zip`;
  const dest = resolve("dist", name);
  const fresh = join(stage, name);
  execFileSync("zip", ["-q", "-1", "-yr", fresh, "Relay.app"], { cwd: stage });
  copyFileSync(fresh, dest);
  writeFileSync(
    `${dest}.sha256`,
    `${createHash("sha256").update(readFileSync(dest)).digest("hex")}  ${name}\n`,
  );
  console.log("Unsigned preview", dest);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
