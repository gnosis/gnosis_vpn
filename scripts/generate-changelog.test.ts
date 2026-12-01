import { assertEquals, assertRejects } from "@std/assert";
import {
  type ChangelogEntry,
  collectChangelogEntries,
  type Config,
  debianFormat,
  extractChangelogType,
  getReleaseType,
  getUrgencyLevel,
  githubFormat,
  jsonFormat,
  parseBackport,
  readConfig,
  rfc2822Date,
  rpmFormat,
  zulipFormat,
} from "./generate-changelog.ts";

function makeEntry(overrides: Partial<ChangelogEntry> = {}): ChangelogEntry {
  return {
    repository: overrides.repository ?? "gnosis/gnosis_vpn",
    id: overrides.id ?? "1",
    title: overrides.title ?? "test title",
    author: overrides.author ?? "testuser",
    labels: overrides.labels ?? "",
    state: overrides.state ?? "closed",
    date: overrides.date ?? "2024-01-15",
    changelog_type: overrides.changelog_type ?? "other",
    component: overrides.component ?? "Client",
  };
}

// --- extractChangelogType ---

Deno.test("extractChangelogType - conventional commit titles", () => {
  assertEquals(extractChangelogType("feat: add new button"), "feat");
  assertEquals(extractChangelogType("fix(auth): resolve login issue"), "fix");
  assertEquals(extractChangelogType("refactor: clean up code"), "refactor");
  assertEquals(extractChangelogType("ci: update pipeline"), "ci");
  assertEquals(extractChangelogType("docs: update readme"), "docs");
  assertEquals(extractChangelogType("chore(deps): bump version"), "chore");
});

Deno.test("extractChangelogType - no colon defaults to other", () => {
  assertEquals(extractChangelogType("update readme file"), "other");
  assertEquals(extractChangelogType("bump version"), "other");
});

Deno.test("extractChangelogType - edge cases", () => {
  assertEquals(extractChangelogType("FEAT: uppercase type"), "feat");
  assertEquals(extractChangelogType("Fix: capitalized type"), "fix");
  assertEquals(extractChangelogType(": empty prefix"), "other");
});

// --- getReleaseType ---

Deno.test("getReleaseType - stable release", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({ labels: "enhancement" }),
  ];
  assertEquals(getReleaseType(entries, "1.2.3"), "stable");
});

Deno.test("getReleaseType - unstable due to rc version", () => {
  assertEquals(getReleaseType([], "1.2.0-rc.1"), "unstable");
});

Deno.test("getReleaseType - unstable for alpha, beta and snapshot versions", () => {
  assertEquals(getReleaseType([], "1.2.3-alpha.1"), "unstable");
  assertEquals(getReleaseType([], "1.2.3-beta.2"), "unstable");
  assertEquals(getReleaseType([], "1.2.3-0.20261117010203"), "unstable");
  assertEquals(getReleaseType([], "1.2.3+pr.5"), "stable");
});

Deno.test("getReleaseType - unstable due to x.y.0 version", () => {
  assertEquals(getReleaseType([], "1.2.0"), "unstable");
});

Deno.test("getReleaseType - unstable due to breaking label", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({ labels: "breaking" }),
  ];
  assertEquals(getReleaseType(entries, "1.2.3"), "unstable");
});

Deno.test("getReleaseType - unstable due to experimental label", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({ labels: "experimental" }),
  ];
  assertEquals(getReleaseType(entries, "1.2.3"), "unstable");
});

// --- getUrgencyLevel ---

Deno.test("getUrgencyLevel - optional for rc versions", () => {
  assertEquals(getUrgencyLevel("1.2.0-rc.1"), "optional");
});

Deno.test("getUrgencyLevel - optional for any prerelease", () => {
  assertEquals(getUrgencyLevel("1.2.3-alpha.1"), "optional");
  assertEquals(getUrgencyLevel("1.2.3-0.20261117010203"), "optional");
});

Deno.test("getUrgencyLevel - optional for x.y.0 versions", () => {
  assertEquals(getUrgencyLevel("1.2.0"), "optional");
});

Deno.test("getUrgencyLevel - medium for stable patches", () => {
  assertEquals(getUrgencyLevel("1.2.3"), "medium");
  assertEquals(getUrgencyLevel("0.5.1"), "medium");
});

// --- zulipFormat ---

Deno.test("zulipFormat formats snapshot entries and download links", () => {
  const output = zulipFormat(
    [
      {
        id: "123",
        title: "fix(cli): improve login flow",
        author: "octocat",
        repository: "gnosis/gnosis_vpn-client",
        component: "cli",
      } as ChangelogEntry,
    ],
    "1.0.1-0.20260514143052",
    "1.0.0+20260514143052",
    "1.0.0^20260514143052",
    "0.56.1",
    "0.6.1",
    "1.2.3",
  );

  if (
    !output.includes("A new snapshot build is available for testing with the following new content:\n\n")
  ) {
    throw new Error("zulipFormat output is missing the snapshot intro");
  }

  if (
    !output.includes(
      "**Snapshot version:** 1.0.1-0.20260514143052\n**Client version:** 0.56.1, **App version:** 0.6.1, **Toolkit version:** 1.2.3\n\n- [#123]",
    )
  ) {
    throw new Error("zulipFormat output is missing the version block above the listed changes");
  }

  if (
    !output.includes(
      "- [#123](https://github.com/gnosis/gnosis_vpn-client/pull/123) [cli] fix(cli): improve login flow by octocat\n",
    )
  ) {
    throw new Error("zulipFormat output is missing the expected PR line");
  }

  if (
    !output.includes(
      "[Mac](https://download.gnosisvpn.io/macos/latest/gnosisvpn_1.0.1-0.20260514143052_arm64.pkg)",
    )
  ) {
    throw new Error("zulipFormat output is missing the versioned Mac download link");
  }

  if (
    !output.includes(
      "[Debian x86_64](https://download.gnosisvpn.io/linux/apt/pool/snapshot/g/gnosisvpn/gnosisvpn_1.0.0+20260514143052_amd64.deb)",
    )
  ) {
    throw new Error("zulipFormat output is missing the Debian x86_64 apt-pool link");
  }

  if (
    !output.includes(
      "[Debian aarch64](https://download.gnosisvpn.io/linux/apt/pool/snapshot/g/gnosisvpn/gnosisvpn_1.0.0+20260514143052_arm64.deb)",
    )
  ) {
    throw new Error("zulipFormat output is missing the Debian aarch64 apt-pool link");
  }

  if (
    !output.includes(
      "[Fedora x86_64](https://download.gnosisvpn.io/linux/rpm/latest/gnosisvpn-1.0.0%5E20260514143052-1.x86_64.rpm)",
    )
  ) {
    throw new Error("zulipFormat output is missing the Fedora x86_64 link");
  }

  if (
    !output.includes(
      "[Fedora aarch64](https://download.gnosisvpn.io/linux/rpm/latest/gnosisvpn-1.0.0%5E20260514143052-1.aarch64.rpm)",
    )
  ) {
    throw new Error("zulipFormat output is missing the Fedora aarch64 link");
  }
});

Deno.test("zulipFormat defaults to the snapshot channel", () => {
  const withDefault = zulipFormat(
    [],
    "1.0.1-0.20260514143052",
    "1.0.0+20260514143052",
    "1.0.0^20260514143052",
    "0.56.1",
    "0.6.1",
    "1.2.3",
  );
  const withExplicit = zulipFormat(
    [],
    "1.0.1-0.20260514143052",
    "1.0.0+20260514143052",
    "1.0.0^20260514143052",
    "0.56.1",
    "0.6.1",
    "1.2.3",
    "snapshot",
  );
  assertEquals(withDefault, withExplicit);
});

// --- githubFormat ---

Deno.test("githubFormat - produces expected markdown sections", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({
      changelog_type: "feat",
      title: "add login",
      component: "Client",
      id: "1",
      author: "alice",
    }),
    makeEntry({
      changelog_type: "fix",
      title: "fix crash",
      component: "App",
      id: "2",
      author: "bob",
    }),
    makeEntry({
      changelog_type: "refactor",
      title: "clean up utils",
      component: "Installer",
      id: "3",
      author: "charlie",
    }),
    makeEntry({
      changelog_type: "ci",
      title: "update CI",
      component: "Client",
      id: "4",
      author: "dave",
    }),
    makeEntry({
      changelog_type: "docs",
      title: "update docs",
      component: "Client",
      id: "5",
      author: "eve",
    }),
    makeEntry({
      changelog_type: "other",
      title: "misc change",
      component: "App",
      id: "6",
      author: "frank",
    }),
  ];

  const result = githubFormat(entries, "0.54.4", "0.56.1", "0.5.0", "0.6.1", "1.2.3", "1.4.2");

  assertEquals(result.includes("## What's Changed"), true);
  assertEquals(result.includes("### New Features"), true);
  assertEquals(result.includes("### Fixes"), true);
  assertEquals(result.includes("### Refactor"), true);
  assertEquals(result.includes("### Automation"), true);
  assertEquals(result.includes("### Documentation"), true);
  assertEquals(result.includes("### Other"), true);
  assertEquals(
    result.includes(
      "[Client] add login by @alice in [gnosis/gnosis_vpn#1](https://github.com/gnosis/gnosis_vpn/pull/1)",
    ),
    true,
  );
  assertEquals(
    result.includes("[App] fix crash by @bob in [gnosis/gnosis_vpn#2](https://github.com/gnosis/gnosis_vpn/pull/2)"),
    true,
  );
  assertEquals(result.includes("GnosisVPN Client"), true);
  assertEquals(result.includes("GnosisVPN App"), true);
  assertEquals(
    result.includes(
      "- **[GnosisVPN Toolkit](https://github.com/gnosis/gnosis_vpn-toolkit)**: Updated from [v1.2.3](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/v1.2.3) to [v1.4.2](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/v1.4.2)",
    ),
    true,
  );
});

Deno.test("githubFormat - toolkit-only update renders component updates", () => {
  const result = githubFormat([], "1.0.0", "1.0.0", "1.0.0", "1.0.0", "1.2.3", "1.4.2");
  assertEquals(result.includes("component updates"), true);
  assertEquals(
    result.includes(
      "- **[GnosisVPN Toolkit](https://github.com/gnosis/gnosis_vpn-toolkit)**: Updated from [v1.2.3](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/v1.2.3) to [v1.4.2](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/v1.4.2)",
    ),
    true,
  );
});

Deno.test("githubFormat - no component updates when versions match", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({ changelog_type: "feat", title: "something" }),
  ];
  const result = githubFormat(entries, "1.0.0", "1.0.0", "1.0.0", "1.0.0", "1.4.2", "1.4.2");
  assertEquals(result.includes("component updates"), false);
});

Deno.test("githubFormat - v-prefix format flip is not a component update", () => {
  const result = githubFormat([], "1.0.0", "v1.0.0", "v1.0.0", "1.0.0", "1.4.2", "v1.4.2");
  assertEquals(result.includes("component updates"), false);
});

Deno.test("githubFormat - v-prefixed versions render a single v", () => {
  const result = githubFormat([], "1.0.0", "1.0.0", "1.0.0", "1.0.0", "v1.2.3", "v1.4.2");
  assertEquals(
    result.includes(
      "- **[GnosisVPN Toolkit](https://github.com/gnosis/gnosis_vpn-toolkit)**: Updated from [v1.2.3](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/v1.2.3) to [v1.4.2](https://github.com/gnosis/gnosis_vpn-toolkit/releases/tag/v1.4.2)",
    ),
    true,
  );
  assertEquals(result.includes("vv"), false);
});

Deno.test("githubFormat - a missing previous version renders no component update", () => {
  // A line before its first build: nothing to compare against.
  const result = githubFormat([], null, "0.100.1", null, "0.100.0", null, "1.4.2");
  assertEquals(result.includes("component updates"), false);
  // vTag(null) would have produced "[v](.../releases/tag/v)".
  assertEquals(result.includes("releases/tag/v)"), false);
  assertEquals(result.includes("[v]"), false);
});

Deno.test("githubFormat - a missing previous version does not hide the other components", () => {
  const result = githubFormat([], null, "0.100.1", "1.0.0", "1.0.0", "1.2.3", "1.4.2");
  assertEquals(result.includes("component updates"), true);
  assertEquals(result.includes("GnosisVPN Toolkit"), true);
  assertEquals(result.includes("GnosisVPN Client"), false);
  assertEquals(result.includes("GnosisVPN App"), false);
});

// --- debianFormat ---

Deno.test("debianFormat - line truncation at 80 chars", () => {
  const longTitle = "a".repeat(200);
  const entries: ChangelogEntry[] = [
    makeEntry({ title: longTitle, author: "dev", id: "99" }),
  ];
  const result = debianFormat(entries, "1.2.3", "1.2.3");
  const lines = result.split("\n");
  for (const line of lines) {
    if (line.startsWith("  * ")) {
      assertEquals(
        line.length <= 80,
        true,
        `Line exceeds 80 chars: "${line}" (${line.length})`,
      );
    }
  }
});

Deno.test("debianFormat - contains RFC 2822 date", () => {
  const entries: ChangelogEntry[] = [makeEntry({})];
  const result = debianFormat(entries, "1.2.3", "1.2.3");
  assertEquals(result.includes("+0000"), true);
});

Deno.test("debianFormat - contains version and distribution", () => {
  const entries: ChangelogEntry[] = [makeEntry({})];
  const result = debianFormat(entries, "1.2.3", "1.2.3");
  assertEquals(result.includes("gnosisvpn (1.2.3)"), true);
  assertEquals(result.includes("urgency=medium"), true);
  assertEquals(result.includes("stable"), true);
});

Deno.test("debianFormat - a stanza with no entries carries a placeholder change line", () => {
  const result = debianFormat([], "1.2.3", "1.2.3");
  assertEquals(result.includes("  * No recorded changes since the previous build."), true);
});

Deno.test("debianFormat - snapshot header carries the Debian version, distribution and urgency the SemVer one", () => {
  const result = debianFormat([], "1.0.1-0.20261117010203", "1.0.0+20261117010203");
  assertEquals(result.startsWith("gnosisvpn (1.0.0+20261117010203) unstable; urgency=optional\n"), true);
});

// --- rpmFormat ---

Deno.test("rpmFormat - grouping by date and author", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({
      date: "2024-01-15",
      author: "alice",
      title: "feat(ui): first change",
      changelog_type: "feat",
      component: "Client",
      id: "1",
    }),
    makeEntry({
      date: "2024-01-15",
      author: "alice",
      title: "fix(core): second change",
      changelog_type: "fix",
      component: "Client",
      id: "2",
    }),
    makeEntry({
      date: "2024-01-14",
      author: "bob",
      title: "refactor(api): third change",
      changelog_type: "refactor",
      component: "App",
      id: "3",
    }),
  ];

  const result = rpmFormat(entries, "1.2.3");

  const headerLines = result.split("\n").filter((l) => l.startsWith("* "));
  assertEquals(headerLines.length, 2);

  const entryLines = result.split("\n").filter((l) => l.startsWith("- "));
  assertEquals(entryLines.length, 3);
});

Deno.test("rpmFormat - title prefix stripping", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({
      title: "feat(ui): add button",
      changelog_type: "feat",
      component: "Client",
      id: "10",
    }),
  ];
  const result = rpmFormat(entries, "1.0.0");
  assertEquals(result.includes("add button in #10"), true);
  assertEquals(result.includes("feat(ui): add button"), false);
});

Deno.test("rpmFormat - header carries the rpm version", () => {
  const result = rpmFormat([makeEntry({ id: "11", author: "alice" })], "1.0.0^20261117010203");
  assertEquals(result.split("\n")[0].endsWith(" alice - 1.0.0^20261117010203"), true);
});

// --- jsonFormat ---

Deno.test("jsonFormat - round-trips through JSON.parse", () => {
  const entries: ChangelogEntry[] = [
    makeEntry({ id: "1", title: "test", author: "alice" }),
    makeEntry({ id: "2", title: "test2", author: "bob" }),
  ];
  const result = jsonFormat(entries);
  const parsed = JSON.parse(result);
  assertEquals(Array.isArray(parsed), true);
  assertEquals(parsed.length, 2);
  assertEquals(parsed[0].id, "1");
  assertEquals(parsed[1].author, "bob");
});

// --- rfc2822Date ---

Deno.test("rfc2822Date - formats with +0000 not GMT", () => {
  const date = new Date("2024-01-15T10:30:00Z");
  const result = rfc2822Date(date);
  assertEquals(result.includes("+0000"), true);
  assertEquals(result.includes("GMT"), false);
  assertEquals(result.includes("Mon, 15 Jan 2024"), true);
});

// --- parseBackport ---

Deno.test("parseBackport - the generated prefix form carries the original title", () => {
  const result = parseBackport(
    "[Backport release/hoprdv4] fix(connection): make SURB ramping configurable (GNO-780)",
    "# Description\nBackport of #810 to `release/hoprdv4`.",
  );
  assertEquals(result?.title, "fix(connection): make SURB ramping configurable (GNO-780)");
  assertEquals(result?.sourceNumber, 810);
});

Deno.test("parseBackport - the numbered form carries only the source PR", () => {
  const result = parseBackport("Backport 793 to release/hoprdv4", null);
  assertEquals(result?.title, null);
  assertEquals(result?.sourceNumber, 793);
});

Deno.test("parseBackport - a prefixed title without a resolvable body keeps its title", () => {
  const result = parseBackport("[Backport release/hoprdv4] feat(ui): improve light theme", null);
  assertEquals(result?.title, "feat(ui): improve light theme");
  assertEquals(result?.sourceNumber, null);
});

Deno.test("parseBackport - ordinary PRs are not backports", () => {
  assertEquals(parseBackport("fix: backport of the 0.101 ui changes", null), null);
  assertEquals(parseBackport("feat(ui): improve light theme", "Backport of #123"), null);
});

Deno.test("extractChangelogType - a resolved backport title classifies as its own type", () => {
  const generated = "[Backport release/hoprdv4] fix(core): report reconnecting state";
  // The generated prefix yields a type githubFormat has no section for, which is what filed backports under "Other".
  assertEquals(extractChangelogType(generated), "[backport release/hoprdv4] fix");
  assertEquals(extractChangelogType(parseBackport(generated, null)!.title!), "fix");
});

// --- readConfig ---

const BASE_CONFIG_ENV: Record<string, string> = {
  GH_TOKEN: "test-token",
  GNOSISVPN_PREVIOUS_PACKAGE_VERSION: "0.56.4",
  GNOSISVPN_PACKAGE_VERSION: "0.56.5",
  GNOSISVPN_PREVIOUS_CLIENT_VERSION: "0.54.4",
  GNOSISVPN_CLIENT_VERSION: "0.56.1",
  GNOSISVPN_PREVIOUS_APP_VERSION: "0.5.0",
  GNOSISVPN_APP_VERSION: "0.6.1",
  GNOSISVPN_PREVIOUS_TOOLKIT_VERSION: "1.2.2",
  GNOSISVPN_TOOLKIT_VERSION: "1.2.3",
};

// A null value means "leave the variable unset"; an empty string is what GitHub Actions
// actually passes for a repository variable that was never written.
function withConfigEnv(env: Record<string, string | null>, fn: () => void): void {
  const keys = [
    ...Object.keys(BASE_CONFIG_ENV),
    "GNOSISVPN_CHANGELOG_FORMAT",
    "GITHUB_SHA",
    "GNOSISVPN_CHANNEL",
  ];
  const saved = keys.map((key) => [key, Deno.env.get(key)] as const);
  try {
    for (const key of keys) Deno.env.delete(key);
    for (const [key, value] of Object.entries({ ...BASE_CONFIG_ENV, ...env })) {
      if (value === null) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
    fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
}

Deno.test("readConfig - includes toolkit repository", () => {
  withConfigEnv({}, () => {
    const toolkit = readConfig().repositories.find((r) => r.label === "Toolkit");
    assertEquals(toolkit?.repo, "gnosis/gnosis_vpn-toolkit");
    assertEquals(toolkit?.previousVersion, "1.2.2");
    assertEquals(toolkit?.currentVersion, "1.2.3");
    assertEquals(toolkit?.untaggedRef, null);
  });
});

Deno.test("readConfig - channel defaults to snapshot", () => {
  withConfigEnv({}, () => {
    assertEquals(readConfig().channel, "snapshot");
  });
});

Deno.test("readConfig - an empty channel falls back to snapshot", () => {
  // pr/commit builds pass GNOSISVPN_CHANNEL="" since they are never published.
  withConfigEnv({ GNOSISVPN_CHANNEL: "" }, () => {
    assertEquals(readConfig().channel, "snapshot");
  });
});

Deno.test("readConfig - an empty previous version means no previous build", () => {
  // A repository variable that was never written arrives as an empty string, not as unset.
  withConfigEnv({ GNOSISVPN_PREVIOUS_CLIENT_VERSION: "" }, () => {
    const repositories = readConfig().repositories;
    assertEquals(repositories.find((r) => r.label === "Client")?.previousVersion, null);
    assertEquals(repositories.find((r) => r.label === "Toolkit")?.previousVersion, "1.2.2");
  });
});

Deno.test("readConfig - an unset previous version means no previous build", () => {
  withConfigEnv({ GNOSISVPN_PREVIOUS_CLIENT_VERSION: null }, () => {
    assertEquals(readConfig().repositories.find((r) => r.label === "Client")?.previousVersion, null);
  });
});

Deno.test("readConfig - all four previous versions may be missing", () => {
  // The first build of a new release line, before its update job has written its variables.
  withConfigEnv({
    GNOSISVPN_PREVIOUS_PACKAGE_VERSION: "",
    GNOSISVPN_PREVIOUS_CLIENT_VERSION: "",
    GNOSISVPN_PREVIOUS_APP_VERSION: "",
    GNOSISVPN_PREVIOUS_TOOLKIT_VERSION: "",
  }, () => {
    for (const repo of readConfig().repositories) {
      assertEquals(repo.previousVersion, null);
    }
  });
});

Deno.test("readConfig - a missing previous version is tolerated on the snapshot channel", () => {
  withConfigEnv({ GNOSISVPN_PREVIOUS_APP_VERSION: "" }, () => {
    assertEquals(readConfig().repositories.find((r) => r.label === "App")?.previousVersion, null);
  });
});

Deno.test("readConfig - only the installer may be untagged, on the built commit", () => {
  withConfigEnv({ GITHUB_SHA: "abc123" }, () => {
    const repositories = readConfig().repositories;
    assertEquals(repositories.find((r) => r.label === "Installer")?.untaggedRef, "abc123");
    assertEquals(repositories.find((r) => r.label === "Client")?.untaggedRef, null);
    assertEquals(repositories.find((r) => r.label === "App")?.untaggedRef, null);
    assertEquals(repositories.find((r) => r.label === "Toolkit")?.untaggedRef, null);
  });
});

async function withFetchMock(
  handler: (url: string) => Response,
  fn: (urls: string[]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    urls.push(url);
    return Promise.resolve(handler(url));
  }) as typeof fetch;

  try {
    await fn(urls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function mergedPR(number: number, mergeCommit: string, title: string) {
  return {
    number,
    title,
    body: null,
    state: "closed",
    merged_at: "2026-11-30T19:00:00Z",
    merge_commit_sha: mergeCommit,
    user: { login: "dev" },
    labels: [],
  };
}

function clientConfig(previousVersion: string, currentVersion: string): Config {
  return {
    repositories: [{
      repo: "gnosis/gnosis_vpn-client",
      label: "Client",
      untaggedRef: null,
      previousVersion,
      currentVersion,
    }],
    format: "github",
    channel: "stable",
    ghApiMaxAttempts: 1,
    ghToken: "test-token",
  };
}

async function quietly(fn: () => Promise<void>): Promise<void> {
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    await fn();
  } finally {
    console.error = originalConsoleError;
  }
}

// v1.3.1: tag dates are commit dates, the merge queue set later merged_at values, and date windows got both ends wrong.
Deno.test("collectChangelogEntries - lists the PRs between two tags, newest first, whatever their merge dates", async () => {
  await quietly(() =>
    withFetchMock((url) => {
      if (url.includes("/compare/v1.3.0...v1.3.1")) {
        return Response.json({ commits: [{ sha: "bump" }, { sha: "c1108" }, { sha: "c1109" }] });
      }
      if (url.endsWith("/commits/bump/pulls")) return Response.json([]);
      if (url.endsWith("/commits/c1108/pulls")) {
        return Response.json([
          { ...mergedPR(1200, "other", "feat: unmerged PR that contains the commit"), merged_at: null },
          mergedPR(1108, "c1108", "fix: expect all events from blokli in snapshot"),
        ]);
      }
      if (url.endsWith("/commits/c1109/pulls")) {
        return Response.json([mergedPR(1109, "c1109", "chore: bump to latest edge-client")]);
      }
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }, async () => {
      const entries = await collectChangelogEntries(clientConfig("1.3.0", "1.3.1"));
      assertEquals(entries.map((entry) => entry.id), ["1109", "1108"]);
    })
  );
});

Deno.test("collectChangelogEntries - a +pr version compares the PRs' merge commits, also on a release branch", async () => {
  await quietly(() =>
    withFetchMock((url) => {
      if (url.endsWith("/pulls/800")) return Response.json(mergedPR(800, "m800", "chore: earlier"));
      if (url.endsWith("/pulls/801")) return Response.json(mergedPR(801, "m801", "chore(deps): bump edgli"));
      if (url.includes("/compare/m800...m801")) return Response.json({ commits: [{ sha: "m801" }] });
      if (url.endsWith("/commits/m801/pulls")) return Response.json([mergedPR(801, "m801", "chore(deps): bump edgli")]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }, async () => {
      const entries = await collectChangelogEntries(clientConfig("0.96.1+pr.800", "0.96.1+pr.801"));
      assertEquals(entries.map((entry) => entry.id), ["801"]);
    })
  );
});

Deno.test("collectChangelogEntries - an untagged installer release compares up to its branch", async () => {
  const config = clientConfig("1.3.0", "1.3.1");
  config.repositories[0] = {
    ...config.repositories[0],
    repo: "gnosis/gnosis_vpn",
    label: "Installer",
    untaggedRef: "main",
  };

  await quietly(() =>
    withFetchMock((url) => {
      if (url.endsWith("/releases/tags/v1.3.1")) return new Response("Not Found", { status: 404 });
      if (url.includes("/compare/v1.3.0...main")) {
        return Response.json({ commits: [{ sha: "c981" }] });
      }
      if (url.endsWith("/commits/c981/pulls")) return Response.json([mergedPR(981, "c981", "ci(ipfs): bump")]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }, async () => {
      const entries = await collectChangelogEntries(config);
      assertEquals(entries.map((entry) => entry.id), ["981"]);
    })
  );
});

Deno.test("collectChangelogEntries - follows compare pages until every commit is seen", async () => {
  const firstPage = Array.from({ length: 100 }, (_, i) => ({ sha: `p1-${i}` }));
  await quietly(() =>
    withFetchMock((url) => {
      if (url.includes("/compare/") && url.endsWith("page=1")) {
        return Response.json({ commits: firstPage });
      }
      if (url.includes("/compare/") && url.endsWith("page=2")) {
        return Response.json({ commits: [{ sha: "last" }] });
      }
      if (url.endsWith("/commits/last/pulls")) {
        return Response.json([mergedPR(5, "last", "fix: last")]);
      }
      if (url.includes("/commits/p1-")) return Response.json([]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }, async () => {
      const entries = await collectChangelogEntries(clientConfig("1.3.0", "1.3.1"));
      assertEquals(entries.map((entry) => entry.id), ["5"]);
    })
  );
});

Deno.test("collectChangelogEntries - prerelease component tags compare tag to tag", async () => {
  await quietly(() =>
    withFetchMock((url) => {
      if (url.includes("/compare/v1.0.0-rc.1...v1.0.0-rc.2")) return Response.json({ commits: [{ sha: "c7" }] });
      if (url.endsWith("/commits/c7/pulls")) return Response.json([mergedPR(7, "c7", "fix: rc change")]);
      throw new Error(`Unexpected GitHub API request: ${url}`);
    }, async () => {
      const entries = await collectChangelogEntries(clientConfig("1.0.0-rc.1", "1.0.0-rc.2"));
      assertEquals(entries.map((entry) => entry.id), ["7"]);
    })
  );
});

Deno.test("collectChangelogEntries - an unmerged +pr version stops the run", async () => {
  const originalExit = Deno.exit;
  Deno.exit = (code?: number): never => {
    throw new Error(`exit ${code}`);
  };
  try {
    await quietly(() =>
      withFetchMock((url) => {
        if (url.endsWith("/pulls/800")) return Response.json(mergedPR(800, "m800", "chore: earlier"));
        if (url.endsWith("/pulls/801")) {
          return Response.json({ ...mergedPR(801, "test-merge", "chore: open"), state: "open", merged_at: null });
        }
        throw new Error(`Unexpected GitHub API request: ${url}`);
      }, async () => {
        await assertRejects(
          () => collectChangelogEntries(clientConfig("0.96.1+pr.800", "0.96.1+pr.801")),
          Error,
          "exit 1",
        );
      })
    );
  } finally {
    Deno.exit = originalExit;
  }
});
