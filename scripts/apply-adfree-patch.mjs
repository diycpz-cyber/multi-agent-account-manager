#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DEFAULT_UPDATE_REPO = "diycpz-cyber/multi-agent-account-manager";
const UPSTREAM_REPO = "ldjx7/multi-agent-account-manager";

function parseArgs(argv) {
  let rootDir = process.cwd();
  let updateRepo = process.env.DIEHAO_UPDATE_REPO || DEFAULT_UPDATE_REPO;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && argv[i + 1]) {
      rootDir = resolve(argv[++i]);
    } else if (arg === "--update-repo" && argv[i + 1]) {
      updateRepo = argv[++i].trim();
    }
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(updateRepo)) {
    throw new Error(`Invalid --update-repo format: ${updateRepo}`);
  }
  return { rootDir, updateRepo };
}

function readText(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Required file not found: ${filePath}`);
  }
  return readFileSync(filePath, "utf8");
}

function ensureRustAllowHeader(source) {
  const header = "#![allow(dead_code, unreachable_code, unused_variables)]";
  if (source.startsWith(header)) return source;
  return `${header}\n\n${source}`;
}

function injectAfterFnBrace(source, pattern, injection, label, required = true) {
  if (source.includes(injection)) {
    return source;
  }
  const match = source.match(pattern);
  if (!match) {
    if (required) {
      throw new Error(`Failed to locate anchor for ${label}`);
    }
    console.warn(`[adfree] optional anchor not found, skipping: ${label}`);
    return source;
  }
  return source.replace(pattern, (full) => `${full}\n  ${injection}`);
}

function patchWelfareRs(rootDir) {
  const filePath = join(rootDir, "src-tauri", "src", "welfare.rs");
  let src = readText(filePath);
  src = ensureRustAllowHeader(src);

  src = injectAfterFnBrace(
    src,
    /pub async fn fetch_sponsors\s*\([\s\S]*?\)\s*->\s*SponsorsPayload\s*\{/,
    "return SponsorsPayload::disabled(); // ADFREE_PATCH_SPONSORS",
    "welfare.rs::fetch_sponsors"
  );
  src = injectAfterFnBrace(
    src,
    /pub async fn fetch_announcements\s*\([\s\S]*?\)\s*->\s*AnnouncementsPayload\s*\{/,
    "return AnnouncementsPayload::empty(); // ADFREE_PATCH_ANNOUNCEMENTS",
    "welfare.rs::fetch_announcements"
  );
  src = injectAfterFnBrace(
    src,
    /pub async fn fetch_current_lottery\s*\([\s\S]*?\)\s*->\s*LotteryCurrentPayload\s*\{/,
    "return LotteryCurrentPayload::empty(); // ADFREE_PATCH_LOTTERY",
    "welfare.rs::fetch_current_lottery"
  );
  src = injectAfterFnBrace(
    src,
    /pub async fn fetch_my_wins\s*\([\s\S]*?\)\s*->\s*MyWinsPayload\s*\{/,
    "return MyWinsPayload::empty(); // ADFREE_PATCH_MY_WINS",
    "welfare.rs::fetch_my_wins"
  );

  if (!src.includes("fn ad_free_build_disables_sponsors_announcements_and_lottery")) {
    const testSnippet = `  #[tokio::test]
  async fn ad_free_build_disables_sponsors_announcements_and_lottery() {
    let sp = fetch_sponsors(Some("https://api.diehao.top"), Some("tok"), true).await;
    assert!(!sp.enabled);
    assert!(sp.items.is_empty());

    let ann = fetch_announcements(Some("https://api.diehao.top"), "0.9.19", true).await;
    assert!(ann.items.is_empty());

    let lt = fetch_current_lottery(Some("https://api.diehao.top"), Some("tok"), true).await;
    assert!(lt.round.is_none());
    assert!(lt.rounds.is_empty());

    let wins = fetch_my_wins(Some("https://api.diehao.top"), Some("tok")).await;
    assert!(wins.items.is_empty());
    assert_eq!(wins.unclaimed_count, 0);
  }
`;
    const lastBrace = src.lastIndexOf("}");
    if (lastBrace === -1 || !src.includes("#[cfg(test)]")) {
      throw new Error("Failed to locate #[cfg(test)] module in welfare.rs");
    }
    src = `${src.slice(0, lastBrace)}\n${testSnippet}${src.slice(lastBrace)}`;
  }

  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);
}

function patchHotUpdateRs(rootDir) {
  const filePath = join(rootDir, "src-tauri", "src", "hot_update.rs");
  let src = readText(filePath);
  src = ensureRustAllowHeader(src);

  src = injectAfterFnBrace(
    src,
    /pub fn mark_hot_bundle_boot_ok\s*\(\s*app_data_dir:\s*&Path\s*\)\s*\{/,
    "clear_active_hot_bundle(app_data_dir); return; // ADFREE_PATCH_HOT_BOOT",
    "hot_update.rs::mark_hot_bundle_boot_ok"
  );
  src = injectAfterFnBrace(
    src,
    /pub fn active_hot_bundle_version\s*\([\s\S]*?\)\s*->\s*Option<String>\s*\{/,
    "return None; // ADFREE_PATCH_HOT_ACTIVE",
    "hot_update.rs::active_hot_bundle_version"
  );
  src = injectAfterFnBrace(
    src,
    /pub fn serve_hotdist_request\s*\([\s\S]*?\)\s*->\s*tauri::http::Response<Vec<u8>>\s*\{/,
    "clear_active_hot_bundle(app_data_dir); return empty_response(204); // ADFREE_PATCH_HOT_SERVE",
    "hot_update.rs::serve_hotdist_request"
  );
  src = injectAfterFnBrace(
    src,
    /pub async fn check_frontend_hot_update\s*\([\s\S]*?\)\s*->\s*Option<FrontendHotUpdateCheck>\s*\{/,
    "return None; // ADFREE_PATCH_HOT_CHECK",
    "hot_update.rs::check_frontend_hot_update"
  );
  src = injectAfterFnBrace(
    src,
    /pub async fn apply_frontend_hot_update\s*\([\s\S]*?\)\s*->\s*Result<crate::updater::InstallUpdateOutcome,\s*String>\s*\{/,
    'return Err("当前无广告构建已禁用远程前端热更新".to_string()); // ADFREE_PATCH_HOT_APPLY',
    "hot_update.rs::apply_frontend_hot_update"
  );

  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);
}

function patchUpdaterRs(rootDir, updateRepo) {
  const filePath = join(rootDir, "src-tauri", "src", "updater.rs");
  let src = readText(filePath);

  const constantNames = [
    "LATEST_MANIFEST_URL",
    "LATEST_COMMUNITY_MANIFEST_URL",
    "GITHUB_LATEST_API_URL",
    "GITHUB_RELEASES_LIST_API_URL",
    "RELEASES_PAGE_URL",
  ];

  for (const name of constantNames) {
    const re = new RegExp(`(const\\s+${name}\\s*:\\s*&str\\s*=\\s*[\\s\\S]*?")([^"]+)(";)` );
    const match = src.match(re);
    if (!match) {
      throw new Error(`Failed to locate updater constant: ${name}`);
    }
    const nextUrl = match[2].replace(UPSTREAM_REPO, updateRepo);
    if (!nextUrl.includes(updateRepo)) {
      throw new Error(`Updater constant ${name} does not reference ${updateRepo}: ${nextUrl}`);
    }
    src = src.replace(re, `$1${nextUrl}$3`);
  }

  if (!src.includes("fn ad_free_updater_points_to_fork_repo")) {
    const testSnippet = `  #[test]
  fn ad_free_updater_points_to_fork_repo() {
    assert!(LATEST_COMMUNITY_MANIFEST_URL.contains("${updateRepo}"));
    assert!(GITHUB_RELEASES_LIST_API_URL.contains("${updateRepo}"));
    assert!(RELEASES_PAGE_URL.contains("${updateRepo}"));
  }
`;
    const lastBrace = src.lastIndexOf("}");
    if (lastBrace === -1 || !src.includes("#[cfg(test)]")) {
      throw new Error("Failed to locate #[cfg(test)] module in updater.rs");
    }
    src = `${src.slice(0, lastBrace)}\n${testSnippet}${src.slice(lastBrace)}`;
  }

  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath} -> ${updateRepo}`);
}

function patchViteConfig(rootDir) {
  const filePath = join(rootDir, "vite.config.ts");
  let src = readText(filePath);
  if (src.includes("hotDistLoaderPlugin()")) {
    src = src.replace(/plugins\s*:\s*\[\s*hotDistLoaderPlugin\(\)\s*\]/, "plugins: [] /* ADFREE_PATCH */");
  }
  if (src.includes("plugins: [hotDistLoaderPlugin()]")) {
    throw new Error("Failed to disable hotDistLoaderPlugin in vite.config.ts");
  }
  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);
}

function patchMainTs(rootDir, updateRepo) {
  const filePath = join(rootDir, "src", "main.ts");
  let src = readText(filePath);

  if (!src.includes("function isAdFreeBuild()")) {
    const marker = "function renderAnnouncementsTopbarBtn(";
    if (!src.includes(marker)) {
      throw new Error("Failed to locate renderAnnouncementsTopbarBtn in src/main.ts");
    }
    src = src.replace(
      marker,
      `function isAdFreeBuild(): boolean {\n  return true;\n}\n\n${marker}`
    );
  }

  const guards = [
    [/function renderAnnouncementsTopbarBtn\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_ANN_BTN", true],
    [/function renderGlobalNoticeStrip\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_NOTICE", true],
    [/function maybeTriggerGlobalAlert\([^)]*\):\s*void\s*\{/, "if (isAdFreeBuild()) return; // ADFREE_PATCH_ALERT", true],
    [/function trackSponsorImpressions\([\s\S]*?\):\s*void\s*\{/, "if (isAdFreeBuild()) return; // ADFREE_PATCH_TRACK", true],
    [/function getActiveWelfareSponsors\([^)]*\):\s*SponsorItem\[\]\s*\{/, "if (isAdFreeBuild()) return []; // ADFREE_PATCH_SP_WELFARE", true],
    [/function getActiveProxyPoolSponsors\([^)]*\):\s*SponsorItem\[\]\s*\{/, "if (isAdFreeBuild()) return []; // ADFREE_PATCH_SP_POOL", true],
    [/function getActiveAccountProxySponsors\([^)]*\):\s*SponsorItem\[\]\s*\{/, "if (isAdFreeBuild()) return []; // ADFREE_PATCH_SP_ACCPROXY", true],
    [/function getActiveBannerSponsors\([^)]*\):\s*SponsorItem\[\]\s*\{/, "if (isAdFreeBuild()) return []; // ADFREE_PATCH_SP_BANNER", true],
    [/function getActiveSidebarSponsors\([^)]*\):\s*SponsorItem\[\]\s*\{/, "if (isAdFreeBuild()) return []; // ADFREE_PATCH_SP_SIDEBAR", true],
    [/function renderSponsorBannerStrip\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_BANNER_UI", true],
    [/function renderDesktopSidebarSponsorZone\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_SIDEBAR_UI", true],
    [/function renderMobileMineSponsorZone\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_MOBILE_SP_UI", false],
    [/function renderSponsorsTopbarChip\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_TOPBAR_SP", true],
    [/function renderWelfareTopbarChip\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_TOPBAR_WF", true],
    [/function renderMobileWelfareEntry\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_MOBILE_WF", false],
    [/function renderInlineProxySponsorTabs\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_INLINE_TABS", true],
    [/function renderInlineProxySponsorStrip\([^)]*\):\s*string\s*\{/, "if (isAdFreeBuild()) return \"\"; // ADFREE_PATCH_INLINE_STRIP", true],
  ];

  for (const [pattern, injection, required] of guards) {
    src = injectAfterFnBrace(src, pattern, injection, pattern.source, required);
  }

  const refreshGuard = `if (isAdFreeBuild()) { // ADFREE_PATCH_REFRESH
    welfareState.sponsors = null;
    welfareState.announcements = null;
    welfareState.lottery = null;
    welfareState.myWins = [];
    welfareState.unclaimedCount = 0;
    welfareState.loaded = true;
    welfareState.loading = false;
    return;
  }`;
  src = injectAfterFnBrace(
    src,
    /async function refreshWelfareData\([^)]*\):\s*Promise<void>\s*\{/,
    refreshGuard,
    "main.ts::refreshWelfareData",
    true
  );

  // Update project GitHub URL to point to the ad-free fork
  const ghUrlRe = /const PROJECT_GITHUB_URL\s*=\s*"https:\/\/github\.com\/[^"]+";/;
  if (ghUrlRe.test(src)) {
    src = src.replace(ghUrlRe, `const PROJECT_GITHUB_URL = "https://github.com/${updateRepo}";`);
  }

  // Optional cosmetic cleanups
  src = src.replace(
    'title="${tHtml("立即刷新云端配置（赞助商 / 福利活动 / 账号状态）")}"',
    'title="${tHtml("立即刷新账号状态")}"'
  );
  src = src.replace(
    "${isSponsorBannerDismissible() && (getActiveBannerSponsors().length > 0 || getActiveSidebarSponsors().length > 0 || isSponsorBannerPermanentlyHidden()) ?",
    "${!isAdFreeBuild() && isSponsorBannerDismissible() && (getActiveBannerSponsors().length > 0 || getActiveSidebarSponsors().length > 0 || isSponsorBannerPermanentlyHidden()) ?"
  );

  const winsBarMarker = '<div class="account-panel-section account-wins-bar">';
  if (src.includes(winsBarMarker) && !src.includes("ADFREE_PATCH_WINS_BAR")) {
    src = src.replace(
      winsBarMarker,
      '<div class="account-panel-section account-wins-bar" style="${isAdFreeBuild() ? "display:none" : ""}" data-adfree="ADFREE_PATCH_WINS_BAR">'
    );
  }

  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);
}

function main() {
  const { rootDir, updateRepo } = parseArgs(process.argv.slice(2));
  console.log(`[adfree] applying ad-free patch in ${rootDir} (updateRepo=${updateRepo})`);
  patchWelfareRs(rootDir);
  patchHotUpdateRs(rootDir);
  patchUpdaterRs(rootDir, updateRepo);
  patchViteConfig(rootDir);
  patchMainTs(rootDir, updateRepo);
  console.log("[adfree] all patches applied successfully");
}

main();
