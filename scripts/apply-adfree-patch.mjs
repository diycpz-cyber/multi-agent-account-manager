#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

function walkRsFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkRsFiles(full, out);
    } else if (name.endsWith(".rs")) {
      out.push(full);
    }
  }
  return out;
}

function addDefaultSpreadToQuotaDetailLiterals(source) {
  let out = "";
  let idx = 0;
  const marker = "QuotaDetail {";
  while (true) {
    const pos = source.indexOf(marker, idx);
    if (pos === -1) {
      out += source.slice(idx);
      break;
    }
    // Skip struct definition `pub struct QuotaDetail {`
    const before = source.slice(Math.max(0, pos - 20), pos);
    if (/\bstruct\s+$/.test(before)) {
      out += source.slice(idx, pos + marker.length);
      idx = pos + marker.length;
      continue;
    }
    // Scan balanced braces from `{`
    const braceStart = pos + marker.length - 1;
    let depth = 0;
    let end = -1;
    let inStr = false;
    let escape = false;
    for (let i = braceStart; i < source.length; i += 1) {
      const ch = source[i];
      if (inStr) {
        if (escape) {
          escape = false;
        } else if (ch === "\\") {
          escape = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) {
      out += source.slice(idx);
      break;
    }
    const body = source.slice(braceStart + 1, end);
    if (body.includes("..Default::default()") || body.includes("invite_remaining")) {
      out += source.slice(idx, end + 1);
      idx = end + 1;
      continue;
    }
    const trimmedRight = body.replace(/\s+$/, "");
    const trailingWs = body.slice(trimmedRight.length);
    const comma = trimmedRight.endsWith(",") ? "" : ",";
    const lineIndentMatch = trailingWs.match(/\n([ \t]*)$/);
    const closeIndent = lineIndentMatch ? lineIndentMatch[1] : "";
    const fieldIndent = `${closeIndent}  `;
    out += source.slice(idx, braceStart + 1);
    out += `${trimmedRight}${comma}\n${fieldIndent}..Default::default()\n${closeIndent}}`;
    idx = end + 1;
  }
  return out;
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
    const re = new RegExp(`(const\\s+${name}\\s*:\\s*&str\\s*=\\s*[\\s\\S]*?")([^"]+)(";)`);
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

function patchQuotaDetailAndLiterals(rootDir) {
  const storagePath = join(rootDir, "src-tauri", "src", "storage.rs");
  let src = readText(storagePath);

  if (!src.includes("pub invite_remaining:")) {
    const structRe = /(pub struct QuotaDetail\s*\{[\s\S]*?pub extra_used_percent:\s*Option<u8>,)/;
    if (!structRe.test(src)) {
      throw new Error("Failed to locate QuotaDetail struct in src-tauri/src/storage.rs");
    }
    src = src.replace(
      structRe,
      `$1
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub invite_remaining: Option<u32>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub invite_max: Option<u32>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub invite_state: Option<String>,`
    );
    writeFileSync(storagePath, src, "utf8");
  }

  // Ensure every QuotaDetail { ... } literal across src-tauri/src has ..Default::default()
  const rsFiles = walkRsFiles(join(rootDir, "src-tauri", "src"));
  let updatedFiles = 0;
  for (const rsPath of rsFiles) {
    const orig = readFileSync(rsPath, "utf8");
    if (!orig.includes("QuotaDetail {")) continue;
    const next = addDefaultSpreadToQuotaDetailLiterals(orig);
    if (next !== orig) {
      writeFileSync(rsPath, next, "utf8");
      updatedFiles += 1;
    }
  }
  console.log(`[adfree] patched QuotaDetail in storage.rs and ${updatedFiles} literal file(s)`);
}

function patchDirectChatRs(rootDir) {
  const filePath = join(rootDir, "src-tauri", "src", "session_manager", "direct_chat.rs");
  let src = readText(filePath);
  const mergeBlock = `if let Some(mut detail) = quota_detail_opt { // ADFREE_PATCH_MERGE_INVITE
      if let Some(prev) = target.quota_detail.as_ref() {
        if detail.invite_remaining.is_none() && detail.invite_state.is_none() {
          detail.invite_remaining = prev.invite_remaining;
          detail.invite_max = prev.invite_max;
          detail.invite_state = prev.invite_state.clone();
        }
        if detail.plan_label.trim().is_empty() && !prev.plan_label.trim().is_empty() {
          detail.plan_label = prev.plan_label.clone();
          detail.plan_value = prev.plan_value.clone();
          detail.plan_subtext = prev.plan_subtext.clone();
          detail.plan_used_percent = prev.plan_used_percent;
          detail.extra_label = prev.extra_label.clone();
          detail.extra_value = prev.extra_value.clone();
          detail.extra_subtext = prev.extra_subtext.clone();
          detail.extra_used_percent = prev.extra_used_percent;
        }
      }
      if target.quota_detail.as_ref() != Some(&detail) {
        target.quota_detail = Some(detail);
        changed = true;
      }
    }`;
  if (!src.includes("ADFREE_PATCH_MERGE_INVITE")) {
    const targetRe =
      /if let Some\(detail\) = quota_detail_opt \{\s*if target\.quota_detail\.as_ref\(\) != Some\(&detail\) \{\s*target\.quota_detail = Some\(detail\);\s*changed = true;\s*\}\s*\}/;
    if (!targetRe.test(src)) {
      throw new Error("Failed to locate quota_detail update block in direct_chat.rs");
    }
    src = src.replace(targetRe, mergeBlock);
  }
  // Ensure Muse accounts refresh quota + invite count via API regardless of lightweight_chat mode
  const filterAnchor = "&& !a.lightweight_chat\n            && (a.provider_id.is_muse()";
  if (src.includes(filterAnchor) && !src.includes("ADFREE_PATCH_MUSE_REFRESH_FILTER")) {
    src = src.replace(
      filterAnchor,
      "&& (!a.lightweight_chat || a.provider_id.is_muse()) // ADFREE_PATCH_MUSE_REFRESH_FILTER\n            && (a.provider_id.is_muse()"
    );
  }
  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);

  // Also preserve invite fields in webview_lifecycle.rs when WebView scrapes quota_detail
  const wvPath = join(rootDir, "src-tauri", "src", "session_manager", "webview_lifecycle.rs");
  let wvSrc = readText(wvPath);
  if (!wvSrc.includes("ADFREE_PATCH_MERGE_INVITE")) {
    const wvTargetRe =
      /if let Some\(detail\) = quota_detail_opt \{\s*if target\.quota_detail\.as_ref\(\) != Some\(&detail\) \{\s*target\.quota_detail = Some\(detail\);\s*changed = true;\s*\}\s*\}/;
    if (!wvTargetRe.test(wvSrc)) {
      throw new Error("Failed to locate quota_detail update block in webview_lifecycle.rs");
    }
    wvSrc = wvSrc.replace(wvTargetRe, mergeBlock);
    writeFileSync(wvPath, wvSrc, "utf8");
    console.log(`[adfree] patched ${wvPath}`);
  }
}

function patchProtocolMuseRs(rootDir) {
  const filePath = join(rootDir, "src-tauri", "src", "protocol_muse.rs");
  let src = readText(filePath);

  // Refresh stale DEFAULT_MUSE_SUB_ACTION_ID so subscription check succeeds on first try without slow chunk scan
  src = src.replace(
    'const DEFAULT_MUSE_SUB_ACTION_ID: &str = "40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63";',
    'const DEFAULT_MUSE_SUB_ACTION_ID: &str = "40c985ea28ddf1a46e03882544f090568fddef8571";'
  );

  // Cap discover_muse_sub_action_id so future action-id rotation never times out returning invite_info
  const discoverCall = "if let Some(fresh_id) = discover_muse_sub_action_id(&client, cookie_header).await {";
  if (src.includes(discoverCall) && !src.includes("ADFREE_PATCH_DISCOVER_TIMEOUT")) {
    src = src.replace(
      discoverCall,
      "if let Ok(Some(fresh_id)) = tokio::time::timeout(Duration::from_secs(5), discover_muse_sub_action_id(&client, cookie_header)).await { // ADFREE_PATCH_DISCOVER_TIMEOUT"
    );
  }

  if (!src.includes("fn parse_muse_invite_response(")) {
    const fnAnchor = "pub async fn fetch_account_status(";
    if (!src.includes(fnAnchor)) {
      throw new Error("Failed to locate fetch_account_status in protocol_muse.rs");
    }
    const helperCode = `#[derive(Debug, Clone, PartialEq, Eq)]
struct MuseInviteInfo {
  remaining: Option<u32>,
  max_uses: Option<u32>,
  state: Option<String>,
}

fn parse_muse_invite_response(body: &str) -> Option<MuseInviteInfo> {
  let val: Value = serde_json::from_str(body).ok()?;
  let obj = val.as_object()?;
  let state = obj
    .get("invite_state")
    .and_then(|v| v.as_str())
    .map(|s| s.trim().to_ascii_uppercase())
    .filter(|s| !s.is_empty());
  let max_uses = obj
    .get("max_uses")
    .and_then(|v| v.as_u64())
    .and_then(|n| u32::try_from(n).ok());
  let use_count = obj
    .get("use_count")
    .and_then(|v| v.as_u64())
    .and_then(|n| u32::try_from(n).ok());
  let explicit_remaining = obj
    .get("uses_remaining")
    .and_then(|v| v.as_u64())
    .and_then(|n| u32::try_from(n).ok());
  let remaining = explicit_remaining
    .or_else(|| match (max_uses, use_count) {
      (Some(m), Some(u)) if m > 0 => Some(m.saturating_sub(u)),
      _ => None,
    })
    .or_else(|| (state.as_deref() == Some("EXHAUSTED")).then_some(0));
  if remaining.is_none() && max_uses.is_none() && state.is_none() {
    return None;
  }
  Some(MuseInviteInfo {
    remaining,
    max_uses,
    state,
  })
}

async fn fetch_muse_invite_info(
  client: &reqwest::Client,
  cookie_header: &str,
) -> Option<MuseInviteInfo> {
  let resp = client
    .get(format!("{MUSE_ORIGIN}/api/hatch/invite"))
    .headers(muse_headers(cookie_header))
    .timeout(Duration::from_secs(8))
    .send()
    .await
    .ok()?;
  if !resp.status().is_success() {
    return None;
  }
  let body = resp.text().await.ok()?;
  parse_muse_invite_response(&body)
}

`;
    src = src.replace(fnAnchor, `${helperCode}${fnAnchor}`);
  }

  if (!src.includes("ADFREE_PATCH_MUSE_INVITE_JOIN")) {
    const statusTailRe =
      /let \(quota_text, quota_percent, quota_detail\) = match parsed \{\s*Some\(\(qt, qp, qd\)\) => \(qt, qp, Some\(qd\)\),\s*None => \(None, None, None\),\s*\};/;
    if (!statusTailRe.test(src)) {
      throw new Error("Failed to locate fetch_account_status result mapping in protocol_muse.rs");
    }
    // Also fetch invite info concurrently with post_muse_sub_action when possible
    const subCallAnchor = "let mut parsed = post_muse_sub_action(&client, cookie_header, &action_id).await;";
    if (src.includes(subCallAnchor)) {
      src = src.replace(
        subCallAnchor,
        "let (mut parsed, invite_info) = tokio::join!(post_muse_sub_action(&client, cookie_header, &action_id), fetch_muse_invite_info(&client, cookie_header)); // ADFREE_PATCH_MUSE_INVITE_JOIN"
      );
      src = src.replace(
        statusTailRe,
        `let (quota_text, quota_percent, mut quota_detail) = match parsed {
    Some((qt, qp, qd)) => (qt, qp, Some(qd)),
    None => (None, None, None),
  };
  if let Some(inv) = invite_info {
    if let Some(ref mut qd) = quota_detail {
      qd.invite_remaining = inv.remaining;
      qd.invite_max = inv.max_uses;
      qd.invite_state = inv.state;
    } else if inv.remaining.is_some() || inv.state.is_some() {
      quota_detail = Some(QuotaDetail {
        invite_remaining: inv.remaining,
        invite_max: inv.max_uses,
        invite_state: inv.state,
        ..Default::default()
      });
    }
  }`
      );
    } else {
      throw new Error("Failed to locate post_muse_sub_action call in fetch_account_status");
    }
  }

  if (!src.includes("fn parse_muse_invite_response_handles_eligible_exhausted_and_ineligible")) {
    const testSnippet = `  #[test]
  fn parse_muse_invite_response_handles_eligible_exhausted_and_ineligible() {
    let eligible = parse_muse_invite_response(
      r#"{"invite_state":"ELIGIBLE","max_uses":3,"use_count":1,"uses_remaining":2}"#,
    )
    .expect("eligible");
    assert_eq!(eligible.remaining, Some(2));
    assert_eq!(eligible.max_uses, Some(3));
    assert_eq!(eligible.state.as_deref(), Some("ELIGIBLE"));

    let exhausted = parse_muse_invite_response(
      r#"{"invite_state":"EXHAUSTED","max_uses":3,"use_count":3,"uses_remaining":0}"#,
    )
    .expect("exhausted");
    assert_eq!(exhausted.remaining, Some(0));
    assert_eq!(exhausted.max_uses, Some(3));
    assert_eq!(exhausted.state.as_deref(), Some("EXHAUSTED"));

    let computed = parse_muse_invite_response(
      r#"{"invite_state":"ELIGIBLE","max_uses":5,"use_count":2,"uses_remaining":null}"#,
    )
    .expect("computed");
    assert_eq!(computed.remaining, Some(3));

    let ineligible = parse_muse_invite_response(
      r#"{"invite_state":"NOT_ELIGIBLE","max_uses":null,"use_count":null,"uses_remaining":null}"#,
    )
    .expect("ineligible");
    assert_eq!(ineligible.remaining, None);
    assert_eq!(ineligible.state.as_deref(), Some("NOT_ELIGIBLE"));
  }
`;
    const lastBrace = src.lastIndexOf("}");
    if (lastBrace === -1 || !src.includes("#[cfg(test)]")) {
      throw new Error("Failed to locate #[cfg(test)] module in protocol_muse.rs");
    }
    src = `${src.slice(0, lastBrace)}\n${testSnippet}${src.slice(lastBrace)}`;
  }

  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);
}

function patchTypesTs(rootDir) {
  const filePath = join(rootDir, "src", "types.ts");
  let src = readText(filePath);
  if (!src.includes("inviteRemaining?:")) {
    const re = /(export interface QuotaDetail\s*\{[\s\S]*?extraUsedPercent:\s*number \| null;)/;
    if (!re.test(src)) {
      throw new Error("Failed to locate QuotaDetail interface in src/types.ts");
    }
    src = src.replace(
      re,
      `$1\n  inviteRemaining?: number | null;\n  inviteMax?: number | null;\n  inviteState?: string | null;`
    );
    writeFileSync(filePath, src, "utf8");
  }
  console.log(`[adfree] patched ${filePath}`);
}

function patchStylesCss(rootDir) {
  const filePath = join(rootDir, "src", "styles.css");
  let src = readText(filePath);
  if (!src.includes(".wx-invite-count-pill")) {
    src += `
/* ADFREE_PATCH_MUSE_INVITE_STYLES */
.wx-invite-count-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
  color: #047857;
  background: rgba(16, 185, 129, 0.14);
  border: 1px solid rgba(16, 185, 129, 0.3);
}

.wx-invite-count-pill.is-zero {
  color: #64748b;
  background: rgba(148, 163, 184, 0.14);
  border-color: rgba(148, 163, 184, 0.28);
}

:root[data-theme="dark"] .wx-invite-count-pill {
  color: #34d399;
  background: rgba(16, 185, 129, 0.18);
  border-color: rgba(52, 211, 153, 0.34);
}

:root[data-theme="dark"] .wx-invite-count-pill.is-zero {
  color: #94a3b8;
  background: rgba(148, 163, 184, 0.16);
  border-color: rgba(148, 163, 184, 0.28);
}

.quota-invite-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #047857;
  background: rgba(16, 185, 129, 0.12);
}

.quota-invite-pill.is-zero {
  color: #64748b;
  background: rgba(148, 163, 184, 0.14);
}

:root[data-theme="dark"] .quota-invite-pill {
  color: #34d399;
  background: rgba(16, 185, 129, 0.18);
}

:root[data-theme="dark"] .quota-invite-pill.is-zero {
  color: #94a3b8;
  background: rgba(148, 163, 184, 0.16);
}
`;
    writeFileSync(filePath, src, "utf8");
  }
  console.log(`[adfree] patched ${filePath}`);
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

  // Wire top-right refresh button to also trigger quota & Muse invite sync
  const topbarRefreshAnchor = "        refreshWelfareData(true, false),";
  if (src.includes(topbarRefreshAnchor) && !src.includes("trigger_quota_sync")) {
    src = src.replace(
      topbarRefreshAnchor,
      `        refreshWelfareData(true, false),\n        invoke("trigger_quota_sync").catch(() => {}),`
    );
  }

  // Optional cosmetic cleanups
  src = src.replace(
    'title="${tHtml("立即刷新云端配置（赞助商 / 福利活动 / 账号状态）")}"',
    'title="${tHtml("立即刷新账号额度与邀请次数")}"'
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

  // Add Muse remaining invite count pill helper and render it on account cards
  if (!src.includes("function renderMuseInvitePillHtml(")) {
    const pillAnchor = "function renderVideoCooldownPillHtml(acc: AccountRecord): string {";
    if (!src.includes(pillAnchor)) {
      throw new Error("Failed to locate renderVideoCooldownPillHtml in src/main.ts");
    }
    const helper = `function renderMuseInvitePillHtml(acc: AccountRecord): string {
  if (acc.providerId !== "muse" || acc.authState !== "authenticated") return "";
  const rem = acc.quotaDetail?.inviteRemaining;
  if (typeof rem !== "number" || !Number.isFinite(rem)) return "";
  const max = acc.quotaDetail?.inviteMax;
  const hasMax = typeof max === "number" && max > 0;
  const used = hasMax ? Math.max(0, max - rem) : null;
  const tooltip = hasMax
    ? rem > 0
      ? t("Muse 还可邀请 {0} 次（共 {1} 次，已用 {2} 次）", rem, max, used ?? 0)
      : t("Muse 邀请次数已用完（0/{0}）", max)
    : rem > 0
      ? t("Muse 还可邀请 {0} 次", rem)
      : t("Muse 邀请次数已用完");
  const cls = rem > 0 ? "" : " is-zero";
  return \`<span class="wx-invite-count-pill\${cls}" title="\${escapeHtml(tooltip)}">\${escapeHtml(t("邀 {0}", rem))}</span>\`;
}

`;
    src = src.replace(pillAnchor, `${helper}${pillAnchor}`);
  }

  // Render Muse invite pill right beside video cooldown pill in desktop & mobile chat rows
  if (!src.includes("${renderMuseInvitePillHtml(acc)}")) {
    const callToken = "${renderVideoCooldownPillHtml(acc)}";
    if (!src.includes(callToken)) {
      throw new Error("Failed to locate ${renderVideoCooldownPillHtml(acc)} in src/main.ts");
    }
    src = src.replaceAll(callToken, `${callToken}\n              \${renderMuseInvitePillHtml(acc)}`);
  }

  // Also show invite pill in desktop contacts account row
  const contactNameAnchor =
    '<div class="wx-contact-name-row">\n                <span class="wx-contact-name">${escapeHtml(localizeAccountAlias(acc.alias))}</span>';
  if (src.includes(contactNameAnchor) && !src.includes("ADFREE_PATCH_CONTACT_INVITE")) {
    src = src.replace(
      contactNameAnchor,
      `${contactNameAnchor}\n                \${renderMuseInvitePillHtml(acc)}<!-- ADFREE_PATCH_CONTACT_INVITE -->`
    );
  }

  // Also show invite quota detail inside renderQuotaDetailPanel (hover popover / drawer / dashboard)
  const quotaMetaAnchor =
    '${shortExtra ? `<span class="quota-extra-pill ${status}" title="${escapeHtml(fullExtraTitle)}">${escapeHtml(shortExtra)}</span>` : ""}';
  if (src.includes(quotaMetaAnchor) && !src.includes("ADFREE_PATCH_QUOTA_INVITE")) {
    const invitePillExpr =
      '${typeof detail.inviteRemaining === "number" ? `<span class="quota-invite-pill ${detail.inviteRemaining > 0 ? "" : "is-zero"}" data-adfree="ADFREE_PATCH_QUOTA_INVITE" title="${escapeHtml(typeof detail.inviteMax === "number" && detail.inviteMax > 0 ? t("还可邀请 {0}/{1} 次", detail.inviteRemaining, detail.inviteMax) : t("还可邀请 {0} 次", detail.inviteRemaining))}">${escapeHtml(typeof detail.inviteMax === "number" && detail.inviteMax > 0 ? t("可邀请 {0}/{1}", detail.inviteRemaining, detail.inviteMax) : t("可邀请 {0}", detail.inviteRemaining))}</span>` : ""}';
    src = src.replace(
      "const metaHtml =\n    shortReset || shortExtra",
      "const hasInviteMeta = typeof detail.inviteRemaining === \"number\";\n  const metaHtml =\n    shortReset || shortExtra || hasInviteMeta"
    );
    src = src.replace(quotaMetaAnchor, `${quotaMetaAnchor}\n          ${invitePillExpr}`);
  }

  writeFileSync(filePath, src, "utf8");
  console.log(`[adfree] patched ${filePath}`);
}

function main() {
  const { rootDir, updateRepo } = parseArgs(process.argv.slice(2));
  console.log(`[adfree] applying ad-free + Muse invite patch in ${rootDir} (updateRepo=${updateRepo})`);
  patchWelfareRs(rootDir);
  patchHotUpdateRs(rootDir);
  patchUpdaterRs(rootDir, updateRepo);
  patchQuotaDetailAndLiterals(rootDir);
  patchDirectChatRs(rootDir);
  patchProtocolMuseRs(rootDir);
  patchTypesTs(rootDir);
  patchStylesCss(rootDir);
  patchViteConfig(rootDir);
  patchMainTs(rootDir, updateRepo);
  console.log("[adfree] all patches applied successfully");
}

main();
