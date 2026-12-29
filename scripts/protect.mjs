// Run locally with the repository owner's GitHub CLI. Does not request or log tokens.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repo = "Kazu-Labs/relay";
const branch = "branches/main";
const reporting = "private-vulnerability-reporting";
const checks = ["offline (ubuntu-latest)", "offline (macos-latest)"].map((context) => ({
  context,
  app_id: 15368,
}));
const policy = {
  required_status_checks: { strict: true, checks },
  enforce_admins: true,
  required_pull_request_reviews: {
    required_approving_review_count: 0,
    dismiss_stale_reviews: true,
  },
  required_conversation_resolution: true,
  restrictions: null,
  allow_force_pushes: false,
  allow_deletions: false,
};
function github(endpoint, method = "GET", body) {
  const raw = execFileSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "--method",
      method,
      `repos/${repo}${endpoint ? `/${endpoint}` : ""}`,
      ...(body ? ["--input", "-"] : []),
    ],
    {
      encoding: "utf8",
      input: body ? JSON.stringify(body) : undefined,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  return raw.trim() ? JSON.parse(raw) : null;
}
export function protect(api, apply = false, log = console.log) {
  const metadata = api("");
  if (
    metadata.full_name !== repo ||
    !metadata.permissions?.admin ||
    metadata.default_branch !== "main" ||
    metadata.private
  )
    throw Error("Verify admin access to public Kazu-Labs/relay with main as default.");
  let ok = true;
  function verify(label, check) {
    try {
      if (!check()) throw Error("Off or incomplete");
      log(`Verified · ${label}`);
    } catch (e) {
      ok = false;
      log(`Pending · ${label} · ${e.stderr?.trim() || e.message}`);
    }
  }
  verify("Private vulnerability reporting", () => {
    if (!api(reporting).enabled && apply) api(reporting, "PUT");
    return api(reporting).enabled === true;
  });
  verify("Protected main", () => {
    const current = api(branch);
    if (current.protected === false && apply) {
      const runs = api("commits/main/check-runs").check_runs;
      if (
        !checks.every((c) =>
          runs.some(
            (r) => r.name === c.context && r.app?.id === c.app_id && r.conclusion === "success",
          ),
        )
      )
        throw Error(
          "Wait for both GitHub Actions jobs to pass on main before enabling required checks.",
        );
      if (api("rules/branches/main").length || api(branch).protected !== false)
        throw Error("Existing rules detected. Review them manually.");
      api(`${branch}/protection`, "PUT", policy);
    }
    if (!api(branch).protected) return false;
    const result = api(`${branch}/protection`);
    const status = result.required_status_checks;
    return (
      !!result.required_pull_request_reviews &&
      result.enforce_admins?.enabled &&
      result.required_conversation_resolution?.enabled &&
      !result.allow_force_pushes?.enabled &&
      !result.allow_deletions?.enabled &&
      status?.strict &&
      checks.every((c) =>
        status.checks.some((x) => x.context === c.context && x.app_id === c.app_id),
      )
    );
  });
  return ok;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.length === 3 && process.argv[2] === "--apply";
  console.log(
    `Kazu-Labs/relay · ${apply ? "applying settings" : "read only, use --apply to enable"}`,
  );
  try {
    if (!protect(github, apply)) process.exitCode = 1;
  } catch (e) {
    console.error(e.stderr?.trim() || e.message);
    process.exitCode = 1;
  }
}
