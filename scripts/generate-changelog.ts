#!/usr/bin/env -S deno run --allow-env --allow-net=api.github.com --allow-read --allow-write=./build

// Generate Release Notes
//
// This script generates comprehensive release notes by aggregating changes from:
// - gnosis_vpn-client, -app and -toolkit, and the gnosis_vpn Installer repository:
//   the PRs whose merge commits are reachable from the current version and not from the previous one
//
// Example:
//   GNOSISVPN_PREVIOUS_PACKAGE_VERSION=0.56.4 \
//   GNOSISVPN_PACKAGE_VERSION=0.56.5 \
//   GNOSISVPN_PREVIOUS_CLIENT_VERSION=0.54.4 \
//   GNOSISVPN_CLIENT_VERSION=0.56.1 \
//   GNOSISVPN_PREVIOUS_APP_VERSION=0.5.0 \
//   GNOSISVPN_APP_VERSION=0.6.1 \
//   GNOSISVPN_PREVIOUS_TOOLKIT_VERSION=1.2.2 \
//   GNOSISVPN_TOOLKIT_VERSION=1.2.3 \
//   GNOSISVPN_CHANGELOG_FORMAT=zulip \
//   GH_TOKEN=... \
//   ./scripts/generate-changelog.ts
//
// The four GNOSISVPN_PREVIOUS_* variables are optional off the stable channel: unset or empty means
// "this line has never built before", and that component contributes no entries. See readPreviousVersion().

// --- Types ---

interface RepoConfig {
  repo: string;
  label: string;
  // Ref for a current version that has no tag yet, i.e. the installer release being built.
  branch: string;
  // null when this line has never built before; select_previous_version() in
  // scripts/resolve-build-versions.sh emits an empty value on purpose to say so.
  previousVersion: string | null;
  currentVersion: string;
  allowMissingRelease: boolean;
}

export interface Config {
  repositories: RepoConfig[];
  format: "zulip" | "github" | "debian" | "json" | "rpm";
  channel: Channel;
  ghApiMaxAttempts: number;
  ghToken: string;
}

/** Release channel a build is published to. */
export type Channel = "stable" | "snapshot";

/** Artifact paths per channel; keep in sync with build_gcs_url() and pool_subpath_for_channel(). */
export const CHANNEL_PATHS: Record<Channel, { debPool: string; macDir: string; rpmDir: string }> = {
  stable: { debPool: "pool/main", macDir: "stable", rpmDir: "stable" },
  snapshot: { debPool: "pool/snapshot", macDir: "latest", rpmDir: "latest" },
};

export interface ChangelogEntry {
  repository: string;
  id: string;
  title: string;
  author: string;
  labels: string;
  state: string;
  date: string;
  changelog_type: string;
  component: string;
}

interface GitHubPR {
  number: number;
  title: string;
  // Present on the list and detail endpoints; a backport names its source PR here.
  body: string | null;
  state: string;
  merged_at: string | null;
  merge_commit_sha: string | null;
  user: { login: string };
  labels: { name: string }[];
}

interface GitHubComparison {
  total_commits: number;
  commits: { sha: string }[];
}

// --- Logging ---

function log(level: string, message: string): void {
  console.error(`[${level}] ${message}`);
}

// Component versions carry the exact registry tag, which may or may not be
// v-prefixed; this normalizes to the v-prefixed form without doubling the "v".
function vTag(version: string): string {
  return `${version}`.startsWith("v") ? `${version}` : `v${version}`;
}

// --- GitHub API Client ---

async function ghApiCall(
  config: Config,
  repo: string,
  endpoint: string,
  allowNotFound = false,
): Promise<unknown> {
  let attempt = 1;
  let delay = 2000;

  while (attempt <= config.ghApiMaxAttempts) {
    log(
      "DEBUG",
      `GitHub API call attempt ${attempt}/${config.ghApiMaxAttempts}: /repos/${repo}${endpoint}`,
    );

    try {
      const response = await fetch(
        `https://api.github.com/repos/${repo}${endpoint}`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${config.ghToken}`,
            "X-GitHub-Api-Version": "2022-11-28",
          },
        },
      );

      if (response.status === 429 || response.status === 403) {
        const body = await response.text();
        if (
          response.status === 429 ||
          /rate limit|throttle|too many requests/i.test(body)
        ) {
          if (attempt >= config.ghApiMaxAttempts) {
            log(
              "ERROR",
              `GitHub API throttled after ${config.ghApiMaxAttempts} attempts. Rate limit exceeded.`,
            );
            log("ERROR", `Endpoint: /repos/${repo}${endpoint}`);
            log("ERROR", `Last error: ${body}`);
            Deno.exit(1);
          }
          log(
            "WARN",
            `GitHub API throttled (attempt ${attempt}/${config.ghApiMaxAttempts}). Retrying in ${delay / 1000}s...`,
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay *= 2;
          attempt++;
          continue;
        }
      }

      if (response.status === 404 && allowNotFound) {
        log(
          "WARN",
          `GitHub API returned 404 for optional request /repos/${repo}${endpoint}; treating as not found and continuing with fallback behavior.`,
        );
        return null;
      }

      if (!response.ok) {
        const body = await response.text();
        log("ERROR", `GitHub API request failed (${response.status}): ${body}`);
        log("ERROR", `Endpoint: /repos/${repo}${endpoint}`);
        Deno.exit(1);
      }

      return await response.json();
    } catch (error) {
      log("ERROR", `GitHub API request failed: ${error}`);
      log("ERROR", `Endpoint: /repos/${repo}${endpoint}`);
      Deno.exit(1);
    }
  }

  log(
    "ERROR",
    `GitHub API call failed after ${config.ghApiMaxAttempts} attempts`,
  );
  Deno.exit(1);
}

// --- Version Refs ---

// Dates can't bound a release: a tag's date is its commit's date, while a merge queue sets a later merged_at.
async function resolveVersionRef(
  config: Config,
  repo: string,
  version: string,
  fallbackRef: string,
  allowMissingRelease: boolean,
): Promise<string> {
  if (version.includes("+pr.")) {
    const prNumber = version.split("+pr.")[1];
    const pr = (await ghApiCall(config, repo, `/pulls/${prNumber}`)) as GitHubPR;
    if (!pr.merged_at || !pr.merge_commit_sha) {
      log("ERROR", `PR #${prNumber} for ${repo} is not merged. Cannot resolve version ${version}.`);
      Deno.exit(1);
    }
    return pr.merge_commit_sha;
  }

  if (version.includes("+commit.")) {
    return version.split("+commit.")[1];
  }

  if (!/^v?\d+\.\d+\.\d+$/.test(version)) {
    return fallbackRef;
  }

  const tag = vTag(version);
  const release = await ghApiCall(config, repo, `/releases/tags/${tag}`, allowMissingRelease);
  // The installer release being built has no tag yet.
  return release ? tag : fallbackRef;
}

// --- Backports ---

// Backports carry a bot-generated title and author; crediting the source PR keeps them out of "Other".
const BACKPORT_TITLE_PREFIX = /^\[Backport [^\]]*\]\s*(.+)$/i;
const BACKPORT_TITLE_NUMBER = /^Backport #?(\d+) to \S+/i;
const BACKPORT_BODY_SOURCE = /Backport of #(\d+)/i;

export interface BackportRef {
  /** The original title, when the generated one still carries it; null otherwise. */
  title: string | null;
  /** The PR this was backported from; null when neither title nor body names one. */
  sourceNumber: number | null;
}

/** Recognizes both generated backport title shapes. Returns null when the PR is not a backport. */
export function parseBackport(title: string, body: string | null): BackportRef | null {
  const prefixed = title.match(BACKPORT_TITLE_PREFIX);
  const numbered = title.match(BACKPORT_TITLE_NUMBER);
  if (!prefixed && !numbered) return null;

  const source = numbered?.[1] ?? body?.match(BACKPORT_BODY_SOURCE)?.[1];
  return {
    title: prefixed?.[1] ?? null,
    sourceNumber: source ? Number(source) : null,
  };
}

/** Title and author from the source PR; the generated title is a truncatable copy, used only as fallback. */
async function resolveBackport(
  config: Config,
  repoName: string,
  pr: GitHubPR,
): Promise<{ title: string; author: string }> {
  const backport = parseBackport(pr.title, pr.body);
  if (!backport) return { title: pr.title, author: pr.user.login };

  // Nothing to look up: keep whatever the generated title carried, and the bot as author.
  const fallback = { title: backport.title ?? pr.title, author: pr.user.login };
  if (backport.sourceNumber === null) {
    log("WARN", `${repoName}#${pr.number} reads as a backport but names no source PR.`);
    return fallback;
  }

  // A deleted or unreachable source must not fail the release.
  const source = (await ghApiCall(
    config,
    repoName,
    `/pulls/${backport.sourceNumber}`,
    true,
  )) as GitHubPR | null;
  if (!source) {
    log("WARN", `${repoName}#${pr.number}: backport source #${backport.sourceNumber} not found.`);
    return fallback;
  }

  return { title: source.title, author: source.user.login };
}

// --- PR Fetcher ---

const COMPARE_PAGE_SIZE = 100;

async function fetchCommitsBetween(config: Config, repo: string, baseRef: string, headRef: string): Promise<string[]> {
  const shas: string[] = [];
  for (let page = 1;; page++) {
    const comparison = (await ghApiCall(
      config,
      repo,
      `/compare/${baseRef}...${headRef}?per_page=${COMPARE_PAGE_SIZE}&page=${page}`,
    )) as GitHubComparison;
    shas.push(...comparison.commits.map((c) => c.sha));

    const isLastPage = comparison.commits.length < COMPARE_PAGE_SIZE || shas.length >= comparison.total_commits;
    if (isLastPage) return shas;
  }
}

async function fetchMergedPRs(
  config: Config,
  repoName: string,
  baseRef: string,
  headRef: string,
  component: string,
): Promise<ChangelogEntry[]> {
  log("INFO", `Fetching PRs for ${component} between ${baseRef} and ${headRef}...`);

  const shas = await fetchCommitsBetween(config, repoName, baseRef, headRef);
  const entries: ChangelogEntry[] = [];

  // Newest first, matching the order the notes have always used.
  for (const sha of shas.reverse()) {
    const candidates = (await ghApiCall(config, repoName, `/commits/${sha}/pulls`)) as GitHubPR[];
    // A commit also lists unmerged PRs that contain it; only the PR that merged it counts.
    const pr = candidates.find((candidate) => candidate.merge_commit_sha === sha && candidate.merged_at);
    if (!pr?.merged_at) continue;

    const labels = pr.labels.map((l) => l.name).join(", ");
    const state = pr.state.toLowerCase();
    const mergedDate = pr.merged_at.split("T")[0];
    const { title, author } = await resolveBackport(config, repoName, pr);
    const changelogType = extractChangelogType(title);

    log(
      "DEBUG",
      `Processing PR: id=${pr.number}, title=${title}, author=${author}, labels=${labels}, merged_at=${mergedDate}, type=${changelogType}, component=${component}`,
    );

    entries.push({
      repository: repoName,
      id: String(pr.number),
      title,
      author,
      labels,
      state,
      date: mergedDate,
      changelog_type: changelogType,
      component,
    });
  }

  return entries;
}

// --- Changelog Type Extractor ---

export function extractChangelogType(title: string): string {
  if (!title.includes(":")) return "other";
  const prefix = title.split(":")[0].split("(")[0].trim().toLowerCase();
  return prefix || "other";
}

// --- Format Functions ---

export function zulipFormat(
  entries: ChangelogEntry[],
  packageVersion: string,
  debVersion: string,
  rpmVersion: string,
  clientVersion: string,
  appVersion: string,
  toolkitVersion: string,
  channel: Channel = "snapshot",
): string {
  const channelLabel = `${channel.charAt(0).toUpperCase()}${channel.slice(1)}`;
  let content = `A new ${channel} build is available for testing with the following new content:\n\n`;

  content += `**${channelLabel} version:** ${packageVersion}\n`;
  content +=
    `**Client version:** ${clientVersion}, **App version:** ${appVersion}, **Toolkit version:** ${toolkitVersion}\n\n`;

  for (const entry of entries) {
    content +=
      `- [#${entry.id}](https://github.com/${entry.repository}/pull/${entry.id}) [${entry.component}] ${entry.title} by ${entry.author}\n`;
  }
  content += "\nDownload links:";
  const paths = CHANNEL_PATHS[channel];
  const debPool = `https://download.gnosisvpn.io/linux/apt/${paths.debPool}/g/gnosisvpn`;
  content += ` [Mac](https://download.gnosisvpn.io/macos/${paths.macDir}/gnosisvpn_${packageVersion}_arm64.pkg) |`;
  content += ` [Debian x86_64](${debPool}/gnosisvpn_${debVersion}_amd64.deb) |`;
  content += ` [Debian aarch64](${debPool}/gnosisvpn_${debVersion}_arm64.deb) |`;
  // Snapshot rpm versions carry '^', which must be escaped in a URL.
  const rpmBase = `https://download.gnosisvpn.io/linux/rpm/${paths.rpmDir}`;
  content += ` [Fedora x86_64](${rpmBase}/${encodeURIComponent(`gnosisvpn-${rpmVersion}-1.x86_64.rpm`)}) |`;
  content += ` [Fedora aarch64](${rpmBase}/${encodeURIComponent(`gnosisvpn-${rpmVersion}-1.aarch64.rpm`)})\n`;
  return content;
}

export function githubFormat(
  entries: ChangelogEntry[],
  previousCliVersion: string | null,
  currentCliVersion: string,
  previousAppVersion: string | null,
  currentAppVersion: string,
  previousToolkitVersion: string | null,
  currentToolkitVersion: string,
): string {
  const sections: Record<string, string[]> = {
    "New Features": [],
    Fixes: [],
    Refactor: [],
    Automation: [],
    Documentation: [],
    Other: [],
  };

  for (const entry of entries) {
    const line =
      `- [${entry.component}] ${entry.title} by @${entry.author} in [${entry.repository}#${entry.id}](https://github.com/${entry.repository}/pull/${entry.id})`;
    switch (entry.changelog_type) {
      case "feat":
      case "feature":
        sections["New Features"].push(line);
        break;
      case "fix":
      case "bugfix":
        sections["Fixes"].push(line);
        break;
      case "refactor":
        sections["Refactor"].push(line);
        break;
      case "ci":
      case "cd":
      case "chore":
        sections["Automation"].push(line);
        break;
      case "docs":
      case "documentation":
        sections["Documentation"].push(line);
        break;
      default:
        sections["Other"].push(line);
        break;
    }
  }

  let content = "## What's Changed\n";

  // Compare and render via vTag so a pure "v"-prefix format change in the
  // stored previous-version variables doesn't report a component update. A null previous
  // version has nothing to compare against; vTag(null) would render a broken "[v](.../tag/v)" link.
  const cliUpdated = previousCliVersion !== null && vTag(previousCliVersion) !== vTag(currentCliVersion);
  const appUpdated = previousAppVersion !== null && vTag(previousAppVersion) !== vTag(currentAppVersion);
  const toolkitUpdated = previousToolkitVersion !== null &&
    vTag(previousToolkitVersion) !== vTag(currentToolkitVersion);

  if (cliUpdated || appUpdated || toolkitUpdated) {
    content += "\nThis release contains the following component updates:\n\n";
    if (cliUpdated) {
      content += `- **[GnosisVPN Client](https://github.com/gnosis/gnosis_vpn-client)**: Updated from [${
        vTag(previousCliVersion)
      }](https://github.com/gnosis/gnosis_vpn-client/releases/tag/${vTag(previousCliVersion)}) to [${
        vTag(currentCliVersion)
      }](https://github.com/gnosis/gnosis_vpn-client/releases/tag/${vTag(currentCliVersion)})\n`;
    }
    if (appUpdated) {
      content += `- **[GnosisVPN App](https://github.com/gnosis/gnosis_vpn-app)**: Updated from [${
        vTag(previousAppVersion)
      }](https://github.com/gnosis/gnosis_vpn-app/releases/tag/${vTag(previousAppVersion)}) to [${
        vTag(currentAppVersion)
      }](https://github.com/gnosis/gnosis_vpn-app/releases/tag/${vTag(currentAppVersion)})\n`;
    }
    if (toolkitUpdated) {
      content += `- **[GnosisVPN Toolkit](https://github.com/gnosis/gnosis_vpn-toolkit)**: Updated from [${
        vTag(previousToolkitVersion)
      }](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/${vTag(previousToolkitVersion)}) to [${
        vTag(currentToolkitVersion)
      }](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/${vTag(currentToolkitVersion)})\n`;
    }
    content += "\n";
  }

  for (const [sectionName, lines] of Object.entries(sections)) {
    if (lines.length > 0) {
      content += `\n### ${sectionName}\n\n`;
      content += lines.join("\n") + "\n";
      content += "\n";
    }
  }

  return content;
}

function isPrerelease(version: string): boolean {
  return version.split("+")[0].includes("-");
}

export function getReleaseType(
  entries: ChangelogEntry[],
  version: string,
): string {
  // Check for experimental or breaking labels
  for (const entry of entries) {
    if (/experimental|breaking/i.test(entry.labels)) {
      return "unstable";
    }
  }

  if (isPrerelease(version) || /^\d+\.\d+\.0$/.test(version)) {
    return "unstable";
  }

  return "stable";
}

export function getUrgencyLevel(version: string): string {
  const parts = version.split(".");
  const patchPart = parts[2] || "0";
  const patchNumber = parseInt(patchPart.split("-")[0], 10);

  if (isPrerelease(version) || patchNumber === 0) {
    return "optional";
  }
  return "medium";
}

export function rfc2822Date(date: Date): string {
  return date.toUTCString().replace("GMT", "+0000");
}

export function debianFormat(
  entries: ChangelogEntry[],
  version: string,
  debVersion: string,
): string {
  const distribution = getReleaseType(entries, version);
  const urgency = getUrgencyLevel(version);
  const maintainer = "GnosisVPN (Gnosis VPN) <tech@hoprnet.org>";
  const date = rfc2822Date(new Date());

  let changelog = `gnosisvpn (${debVersion}) ${distribution}; urgency=${urgency}\n`;

  for (const entry of entries) {
    const ref = `${entry.repository}#${entry.id}`;
    const entryLine = `  * ${entry.title} by @${entry.author} in ${ref}\n`;

    if (entryLine.length <= 80) {
      changelog += entryLine;
    } else {
      // Truncate title to fit within 80 characters
      // (entryLine.length - title.length) = overhead
      // Subtract 3 for the "..." that will be appended
      let maxTitleLength = 80 - (entryLine.length - entry.title.length) - 3;
      if (maxTitleLength < 1) maxTitleLength = 1;
      const truncatedTitle = entry.title.substring(0, maxTitleLength);
      changelog += `  * ${truncatedTitle}... by @${entry.author} in ${ref}\n`;
    }
  }

  // A stanza with no change lines reads as a truncated file; say so explicitly instead.
  if (entries.length === 0) {
    changelog += "  * No recorded changes since the previous build.\n";
  }

  changelog += `\n -- ${maintainer}  ${date}\n`;

  return changelog;
}

export function jsonFormat(entries: ChangelogEntry[]): string {
  return JSON.stringify(entries);
}

export function rpmFormat(
  entries: ChangelogEntry[],
  rpmVersion: string,
): string {
  // Sort entries by date and author (newest first)
  const sorted = [...entries].sort((a, b) => {
    const cmp = `${b.date}${b.author}`.localeCompare(`${a.date}${a.author}`);
    return cmp;
  });

  let changelog = "";
  let currentDate = "";
  let currentAuthor = "";

  for (const entry of sorted) {
    if (entry.date !== currentDate || entry.author !== currentAuthor) {
      currentDate = entry.date;
      currentAuthor = entry.author;
      changelog += `* ${entry.date} ${entry.author} - ${rpmVersion}\n`;
    }

    // Remove the type(component): prefix from title if present
    const cleanTitle = entry.title.replace(/^.*\): /, "");
    changelog += `- [${entry.changelog_type}][${entry.component}] ${cleanTitle} in #${entry.id}\n`;
  }

  return changelog;
}

// --- File Writer ---

async function writeChangelog(content: string): Promise<void> {
  const scriptDir = new URL(".", import.meta.url).pathname;
  const buildDir = `${scriptDir}../build/changelog`;
  await Deno.mkdir(buildDir, { recursive: true });

  const filePath = `${buildDir}/changelog`;
  await Deno.writeTextFile(filePath, content);

  // Gzip the changelog
  const gzipPath = `${buildDir}/changelog.gz`;
  const input = new Blob([content]);
  const cs = new CompressionStream("gzip");
  const compressedStream = input.stream().pipeThrough(cs);
  const compressedData = await new Response(compressedStream).arrayBuffer();
  await Deno.writeFile(gzipPath, new Uint8Array(compressedData));
}

// --- Config Reader ---

// Unset or empty means "this line has never built before" — select_previous_version() in
// scripts/resolve-build-versions.sh emits an empty value on purpose, so an empty string must
// not be an error here. Stable is the exception: its variables are always set, so an empty one
// there is a mistake rather than a first build, and must not yield silently empty release notes.
function readPreviousVersion(envVar: string, component: string, channel: Channel): string | null {
  const value = Deno.env.get(envVar);
  if (value) return value;
  if (channel === "stable") {
    console.error(`Error: ${envVar} is required`);
    Deno.exit(1);
  }
  log("WARN", `${envVar} is unset or empty; treating it as "no previous ${component} build on this line"`);
  return null;
}

// Derived from GNOSISVPN_PACKAGE_VERSION by linux_package_version in scripts/common.sh.
function requireEnv(envVar: string): string {
  const value = Deno.env.get(envVar);
  if (!value) {
    console.error(`Error: ${envVar} is required`);
    Deno.exit(1);
  }
  return value;
}

export function readConfig(): Config {
  const ghToken = Deno.env.get("GH_TOKEN");
  if (!ghToken) {
    console.error("Error: GH_TOKEN is required");
    Deno.exit(1);
  }

  // Channel for the download links; pr/commit builds pass an empty value and are never published.
  // Read before the versions: it decides whether a missing previous version is fatal.
  const channelName = Deno.env.get("GNOSISVPN_CHANNEL") || "snapshot";
  if (!["stable", "snapshot"].includes(channelName)) {
    console.error(`Error: Unsupported channel: ${channelName}`);
    console.error("Supported channels: stable, snapshot");
    Deno.exit(1);
  }
  const channel = channelName as Channel;

  const previousPackageVersion = readPreviousVersion("GNOSISVPN_PREVIOUS_PACKAGE_VERSION", "Installer", channel);

  const currentPackageVersion = Deno.env.get("GNOSISVPN_PACKAGE_VERSION");
  if (!currentPackageVersion) {
    console.error("Error: GNOSISVPN_PACKAGE_VERSION is required");
    Deno.exit(1);
  }

  const previousCliVersion = readPreviousVersion("GNOSISVPN_PREVIOUS_CLIENT_VERSION", "Client", channel);

  const currentCliVersion = Deno.env.get("GNOSISVPN_CLIENT_VERSION");
  if (!currentCliVersion) {
    console.error("Error: GNOSISVPN_CLIENT_VERSION is required");
    Deno.exit(1);
  }

  const previousAppVersion = readPreviousVersion("GNOSISVPN_PREVIOUS_APP_VERSION", "App", channel);

  const currentAppVersion = Deno.env.get("GNOSISVPN_APP_VERSION");
  if (!currentAppVersion) {
    console.error("Error: GNOSISVPN_APP_VERSION is required");
    Deno.exit(1);
  }

  const previousToolkitVersion = readPreviousVersion("GNOSISVPN_PREVIOUS_TOOLKIT_VERSION", "Toolkit", channel);

  const currentToolkitVersion = Deno.env.get("GNOSISVPN_TOOLKIT_VERSION");
  if (!currentToolkitVersion) {
    console.error("Error: GNOSISVPN_TOOLKIT_VERSION is required");
    Deno.exit(1);
  }

  const format = Deno.env.get("GNOSISVPN_CHANGELOG_FORMAT") || "github";
  if (!["zulip", "github", "debian", "json", "rpm"].includes(format)) {
    console.error(`Error: Unsupported format: ${format}`);
    console.error("Supported formats: zulip, github, debian, json, rpm");
    Deno.exit(1);
  }

  return {
    repositories: [
      {
        repo: "gnosis/gnosis_vpn",
        label: "Installer",
        branch: Deno.env.get("GNOSISVPN_PACKAGE_BRANCH") || "main",
        previousVersion: previousPackageVersion,
        currentVersion: currentPackageVersion,
        allowMissingRelease: true, // Allow missing release for installer since it may not be created yet
      },
      {
        repo: "gnosis/gnosis_vpn-client",
        label: "Client",
        branch: "main",
        previousVersion: previousCliVersion,
        currentVersion: currentCliVersion,
        allowMissingRelease: false,
      },
      {
        repo: "gnosis/gnosis_vpn-app",
        label: "App",
        branch: "main",
        previousVersion: previousAppVersion,
        currentVersion: currentAppVersion,
        allowMissingRelease: false,
      },
      {
        repo: "gnosis/gnosis_vpn-toolkit",
        label: "Toolkit",
        branch: "main",
        previousVersion: previousToolkitVersion,
        currentVersion: currentToolkitVersion,
        allowMissingRelease: false,
      },
    ],
    format: format as Config["format"],
    channel,
    ghApiMaxAttempts: parseInt(Deno.env.get("GH_API_MAX_ATTEMPTS") || "6", 10),
    ghToken,
  };
}

export async function collectChangelogEntries(config: Config): Promise<ChangelogEntry[]> {
  const allEntries: ChangelogEntry[] = [];

  for (const { repo, label, branch, previousVersion, currentVersion, allowMissingRelease } of config.repositories) {
    if (previousVersion === null) {
      log("INFO", `${label}: no previous version on this line, skipping its PR range`);
      continue;
    }
    if (previousVersion === currentVersion) continue;

    // The previous version always exists, so it never falls back to the branch.
    const baseRef = await resolveVersionRef(config, repo, previousVersion, branch, false);
    const headRef = await resolveVersionRef(config, repo, currentVersion, branch, allowMissingRelease);
    const entries = await fetchMergedPRs(config, repo, baseRef, headRef, label);
    allEntries.push(...entries);
  }

  return allEntries;
}

// --- Main ---

async function main(): Promise<void> {
  const config = readConfig();

  console.error("Generating release notes...");
  for (const { label, previousVersion, currentVersion, branch } of config.repositories) {
    console.error(`  ${label}: ${previousVersion ?? "(none)"} -> ${currentVersion} (untagged: ${branch})`);
  }
  console.error(`  Format: ${config.format}`);
  console.error("");

  // Fetch PRs from all repositories
  const allEntries = await collectChangelogEntries(config);

  console.error("");
  console.error(`Fetched ${allEntries.length} PRs total`);
  console.error("");

  // Generate changelog content
  let content: string;
  const cliRepo = config.repositories.find((r) => r.label === "Client")!;
  const appRepo = config.repositories.find((r) => r.label === "App")!;
  const packageRepo = config.repositories.find((r) => r.label === "Installer")!;
  const toolkitRepo = config.repositories.find((r) => r.label === "Toolkit")!;
  switch (config.format) {
    case "zulip":
      content = zulipFormat(
        allEntries,
        packageRepo.currentVersion,
        requireEnv("GNOSISVPN_DEB_VERSION"),
        requireEnv("GNOSISVPN_RPM_VERSION"),
        cliRepo.currentVersion,
        appRepo.currentVersion,
        toolkitRepo.currentVersion,
        config.channel,
      );
      break;
    case "github":
      content = githubFormat(
        allEntries,
        cliRepo.previousVersion,
        cliRepo.currentVersion,
        appRepo.previousVersion,
        appRepo.currentVersion,
        toolkitRepo.previousVersion,
        toolkitRepo.currentVersion,
      );
      break;
    case "debian":
      content = debianFormat(allEntries, packageRepo.currentVersion, requireEnv("GNOSISVPN_DEB_VERSION"));
      break;
    case "json":
      content = jsonFormat(allEntries);
      break;
    case "rpm":
      content = rpmFormat(allEntries, requireEnv("GNOSISVPN_RPM_VERSION"));
      break;
  }

  // Write changelog files
  await writeChangelog(content);

  // Display the generated notes (to stdout, matching bash behavior)
  console.log("==========================================");
  console.log(content);
  console.log("==========================================");
  console.log("Changelog saved to ./build/changelog/changelog");
  console.log("Compressed changelog saved to ./build/changelog/changelog.gz");
}

if (import.meta.main) {
  await main();
}
