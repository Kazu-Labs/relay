import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { runtime } from "./runtime.mjs";

if (process.platform !== "darwin")
  throw Error("Build Relay.app on a Mac with Xcode command line tools");
const release = process.argv.includes("--release");
const portable = release || process.argv.includes("--portable");
const identity = process.env.RELAY_APPLE_IDENTITY;
const profile = process.env.RELAY_NOTARY_PROFILE;
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const arch = process.arch === "arm64" ? "arm64" : "x86_64";
if (release && (!identity?.startsWith("Developer ID Application: ") || !profile))
  throw Error("Set RELAY_APPLE_IDENTITY and RELAY_NOTARY_PROFILE for a signed release");
const framework = process.env.RELAY_SPARKLE_DIR;
const feed = process.env.RELAY_UPDATE_FEED;
const publicKey = process.env.RELAY_UPDATE_PUBLIC_KEY;
const buildNumber = process.env.RELAY_BUILD_NUMBER || "8";
if (!/^[1-9]\d{0,8}$/.test(buildNumber)) throw Error("Use a positive numeric build number");
if (framework || feed || publicKey) {
  if (
    !release ||
    !framework ||
    !isAbsolute(framework) ||
    !feed ||
    !/^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9._/-]+\.xml$/.test(feed) ||
    !publicKey ||
    !/^[A-Za-z0-9+/]{43}=$/.test(publicKey) ||
    !process.env.RELAY_BUILD_NUMBER
  )
    throw Error(
      "Updates require a signed build, absolute Sparkle directory, HTTPS appcast, public Ed25519 key and increasing build number.",
    );
  const source = resolve(framework, "Sparkle.framework");
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", source]);
}
const stage = portable ? mkdtempSync(resolve("dist", "stage-")) : resolve("dist");
const app = resolve(stage, "Relay.app");
const contents = `${app}/Contents`;
for (const dir of ["MacOS", "Resources"]) mkdirSync(`${contents}/${dir}`, { recursive: true });
if (framework) {
  const folder = resolve(contents, "Frameworks");
  mkdirSync(folder);
  execFileSync("/usr/bin/ditto", [
    resolve(framework, "Sparkle.framework"),
    resolve(folder, "Sparkle.framework"),
  ]);
}
const config = portable
  ? {
      node: "../MacOS/node",
      cli: "runtime/dist/cli.js",
      guide: "runtime/docs/modes.md",
      path: "$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    }
  : {
      node: process.execPath,
      cli: resolve("dist/cli.js"),
      guide: resolve("docs/modes.md"),
      path: process.env.PATH.split(":")
        .filter((x) => isAbsolute(x) && !x.includes("node_modules/"))
        .join(":"),
    };
writeFileSync(`${contents}/Resources/installation.json`, JSON.stringify(config));
writeFileSync(
  `${contents}/Info.plist`,
  `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Relay</string>
<key>CFBundleIdentifier</key><string>dev.kazu.relay.menu</string>
<key>CFBundleName</key><string>Relay</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>${buildNumber}</string>
${
  framework
    ? `<key>SUFeedURL</key><string>${feed}</string>
<key>SUPublicEDKey</key><string>${publicKey}</string>
<key>SUEnableAutomaticChecks</key><false/>
<key>SUAutomaticallyUpdate</key><false/>`
    : ""
}
<key>CFBundleShortVersionString</key><string>${version.split("-")[0]}</string>
<key>LSUIElement</key><true/>
</dict></plist>`,
);
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
run(
  "/usr/bin/xcrun",
  "swiftc",
  "-parse-as-library",
  "-swift-version",
  "5",
  "-O",
  ...(framework
    ? [
        "-D",
        "RELAY_SPARKLE",
        "-F",
        framework,
        "-framework",
        "Sparkle",
        "-Xlinker",
        "-rpath",
        "-Xlinker",
        "@executable_path/../Frameworks",
      ]
    : []),
  "macos/Relay.swift",
  "-o",
  `${contents}/MacOS/Relay`,
);
const sign = (file, ...opts) =>
  run(
    "/usr/bin/codesign",
    "--force",
    "--sign",
    release ? identity : "-",
    ...(release ? ["--timestamp", "--options", "runtime"] : []),
    ...opts,
    file,
  );
if (portable) {
  const dest = `${contents}/Resources/runtime`;
  runtime(dest);
  copyFileSync(process.execPath, `${contents}/MacOS/node`);
  if (release && !process.env.RELAY_NODE_LICENSE)
    throw Error("Provide the official matching Node license file in RELAY_NODE_LICENSE");
  if (process.env.RELAY_NODE_LICENSE)
    copyFileSync(process.env.RELAY_NODE_LICENSE, `${dest}/NODE-LICENSE`);
  sign(`${contents}/MacOS/node`, "--entitlements", "macos/node.plist");
}
sign(app);
run("/usr/bin/codesign", "--verify", "--deep", "--strict", app);
if (portable) {
  symlinkSync("/Applications", resolve(stage, "Applications"));
  const name = `Relay-${version}-${arch}.dmg`;
  const disk = resolve("dist", name);
  run(
    "hdiutil",
    "create",
    "-ov",
    "-volname",
    "Relay",
    "-srcfolder",
    stage,
    "-format",
    "UDZO",
    disk,
  );
  if (release) {
    run("/usr/bin/codesign", "--force", "--timestamp", "--sign", identity, disk);
    run("xcrun", "notarytool", "submit", disk, "--keychain-profile", profile, "--wait");
    run("xcrun", "stapler", "staple", disk);
    run("xcrun", "stapler", "validate", disk);
    run(
      "spctl",
      "--assess",
      "--type",
      "open",
      "--context",
      "context:primary-signature",
      "--verbose",
      disk,
    );
  }
  const hash = createHash("sha256").update(readFileSync(disk)).digest("hex");
  writeFileSync(`${disk}.sha256`, `${hash}  ${name}\n`);
  if (release)
    writeFileSync(
      "dist/relay.rb",
      `cask "relay" do
  version "${version}"
  sha256 "${hash}"
  url "https://github.com/Kazu-Labs/relay/releases/download/v#{version}/Relay-#{version}-${arch}.dmg"
  name "Relay"
  desc "Personal AI conversations and project work over Slack"
  homepage "https://github.com/Kazu-Labs/relay"
  depends_on arch: :${arch === "arm64" ? "arm64" : "x86_64"}
  app "Relay.app"
  quit "dev.kazu.relay.menu"
end
`,
    );
  console.log(release ? "Signed and stapled ·" : "Local ad hoc test only ·", disk);
}
console.log("Ready ·", app);
