// What the Actions of this repository share: an entry of registry/, a manifest read at a release,
// and the index built from both. No dependency: Node runs this file as it is.
import { createHash } from "node:crypto";

/** What a pull request adds: `registry/<owner>/<name>.json`. */
export interface Entry {
  /** `owner/repository` on GitHub, public, of the owner of the entry. */
  repository: string;
  /** The folder of the extension in the repository, "" for its root. */
  path: string;
  /**
   * The number GitHub gives the repository (`gh api repos/<owner>/<repository> --jq .id`). The
   * index notes it and the tool compares it, so the link does not rest on the text of a name alone.
   */
  repositoryId: number;
  /** The versions the maintainers checked by hand, as a range (`>=1.0.0 <=1.1.0`). */
  verified?: string;
  /** Versions taken back: still listed, never offered. */
  revoked?: string[];
}

export interface Read {
  owner: string;
  name: string;
  entry: Entry;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const RANGE = /^(?:(?:>=|>|<=|<|=)?\d+\.\d+\.\d+)(?: (?:>=|>|<=|<)\d+\.\d+\.\d+)*$/;
const KEYS = new Set(["repository", "repositoryId", "path", "verified", "revoked"]);

/** The entry of `file` (its path in this repository), or why it is refused. */
export function readEntry(file: string, text: string): Read | { problems: string[] } {
  const problems: string[] = [];
  const where = /^registry\/([^/]+)\/([^/]+)\.json$/.exec(file);
  if (!where) return { problems: [`${file}: an entry is registry/<owner>/<name>.json`] };
  const [, owner, name] = where as unknown as [string, string, string];
  if (!NAME.test(owner)) problems.push(`${file}: the owner is in lowercase letters, digits and -`);
  if (!NAME.test(name)) problems.push(`${file}: the name is in lowercase letters, digits and -`);
  let entry: Entry;
  try {
    entry = JSON.parse(text) as Entry;
  } catch (error) {
    return { problems: [...problems, `${file}: ${(error as Error).message}`] };
  }
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return { problems: [...problems, `${file}: an entry is an object`] };
  }
  for (const key of Object.keys(entry)) {
    if (!KEYS.has(key)) problems.push(`${file}: unknown field ${key}`);
  }
  if (typeof entry.repository !== "string" || !REPOSITORY.test(entry.repository)) {
    problems.push(`${file}: repository is owner/name on GitHub`);
  }
  if (!Number.isSafeInteger(entry.repositoryId) || entry.repositoryId <= 0) {
    problems.push(`${file}: repositoryId is the number GitHub gives the repository`);
  }
  // Whose repository it is is judged by `problemsOfChange`, against what the entry was: the id is
  // fixed at its first publication and the repository may move since.
  if (
    typeof entry.path !== "string" ||
    entry.path.startsWith("/") ||
    entry.path.endsWith("/") ||
    entry.path.split("/").some((part) => part === ".." || part === ".")
  ) {
    problems.push(`${file}: path is a folder of the repository, "" for its root`);
  }
  if (entry.verified !== undefined && (typeof entry.verified !== "string" || !RANGE.test(entry.verified))) {
    problems.push(`${file}: verified is a range of versions, as ">=1.0.0 <=1.1.0"`);
  } else if (
    entry.verified !== undefined &&
    !entry.verified.split(" ").some((bound) => /^(<=|=|\d)/.test(bound))
  ) {
    // Only what was read is verified: an open range would cover releases nobody has seen yet.
    problems.push(`${file}: verified ends at a version that was checked, as ">=1.0.0 <=1.1.0"`);
  }
  if (
    entry.revoked !== undefined &&
    (!Array.isArray(entry.revoked) || entry.revoked.some((version) => !VERSION.test(String(version))))
  ) {
    problems.push(`${file}: revoked is a list of versions`);
  }
  return problems.length > 0 ? { problems } : { owner, name, entry };
}

/**
 * Why an entry cannot become `entry` from `previous` (undefined for a new one), if it cannot. The
 * id, `owner/name` of its file, is fixed for good at the first publication: from a repository of
 * its owner. Afterwards only the link to the repository changes, when the extension moves to
 * another account, a person's or an organization's, and that is a change the maintainers review:
 * someone who takes the old name on GitHub gets nothing, as the tool follows this link and not the
 * name of the account.
 */
export function problemsOfChange(
  owner: string,
  name: string,
  entry: Pick<Entry, "repository" | "repositoryId">,
  previous: Pick<Entry, "repository" | "repositoryId"> | undefined,
  maintainer: boolean,
): string[] {
  const id = `${owner}/${name}`;
  if (maintainer) return [];
  if (previous === undefined) {
    return entry.repository.split("/")[0]!.toLowerCase() === owner
      ? []
      : [`${id}: a first publication is from a repository of ${owner}, not ${entry.repository}`];
  }
  return entry.repository.toLowerCase() === previous.repository.toLowerCase() &&
    entry.repositoryId === previous.repositoryId
    ? []
    : [
        `${id}: changing its repository from ${previous.repository} to ${entry.repository} is reviewed by the maintainers of this repository: open an issue`,
      ];
}

/** Why a new entry of an id whose entry was removed once cannot be added, if it cannot. */
export function problemsOfRemoval(
  owner: string,
  name: string,
  previous: unknown,
  removedBefore: boolean,
  maintainer: boolean,
): string[] {
  return !maintainer && previous === undefined && removedBefore
    ? [`${owner}/${name}: this id was listed before and its entry removed: open an issue`]
    : [];
}

/** Why `manifest`, read at a release of the entry, cannot be listed, if it cannot. */
export function problemsOfManifest(manifest: unknown, owner: string, name: string): string[] {
  if (typeof manifest !== "object" || manifest === null) return ["extension.json is not an object"];
  const m = manifest as Record<string, unknown>;
  const problems: string[] = [];
  if (m.manifest !== 2) problems.push("extension.json: manifest 2 only");
  if (typeof m.id !== "string" || m.id.toLowerCase() !== `${owner}/${name}`) {
    problems.push(`extension.json: id is ${owner}/${name}, as the entry`);
  }
  if (typeof m.version !== "string" || !VERSION.test(m.version)) {
    problems.push("extension.json: version is major.minor.patch");
  }
  if (typeof m.kind !== "string") problems.push("extension.json: no kind");
  if (typeof m.name !== "string") problems.push("extension.json: no name");
  return problems;
}

/** The family, language and tools of an `appKind` block, each only when it is well formed. */
export function appKindFacts(block: unknown): Pick<Version, "family" | "language" | "tools"> {
  if (typeof block !== "object" || block === null) return {};
  const { family, language, toolchain } = block as Record<string, unknown>;
  const tools = Array.isArray(toolchain)
    ? toolchain.flatMap((tool: unknown) => {
        const { name, version } = (tool ?? {}) as Record<string, unknown>;
        return typeof name === "string" && typeof version === "string" ? [{ name, version }] : [];
      })
    : [];
  return {
    ...(typeof family === "string" ? { family } : {}),
    ...(typeof language === "string" ? { language } : {}),
    ...(tools.length > 0 ? { tools } : {}),
  };
}

/** The strings of a record of texts by language: what is not a string is left out, never refused. */
export function stringsOf(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, text]) => typeof text === "string"));
}

function numbers(version: string) {
  return version.split(".").map(Number) as [number, number, number];
}

/** Below 0, 0 or above, as `a` is older than, the same as or newer than `b`. */
export function compare(a: string, b: string) {
  const [x, y] = [numbers(a), numbers(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Whether `version` is in `range`, each of its bounds holding. */
export function inRange(version: string, range: string) {
  return range.split(" ").every((bound) => {
    const [, sign = "=", value] = /^(>=|>|<=|<|=)?(.+)$/.exec(bound)!;
    const difference = compare(version, value!);
    if (sign === ">=") return difference >= 0;
    if (sign === ">") return difference > 0;
    if (sign === "<=") return difference <= 0;
    if (sign === "<") return difference < 0;
    return difference === 0;
  });
}

/** What reaches GitHub: `fetch`, or the tests' own. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface Tag {
  name: string;
  commit: string;
}

/**
 * The public repositories of the entries, read through the API of GitHub (its tags and the date of
 * a commit, with the token of the Action when there is one), raw.githubusercontent.com for a file
 * and codeload.github.com for an archive: the same archive the tool downloads to install.
 */
export class GitHub {
  private readonly get: Fetch;
  private readonly token: string | undefined;

  constructor(get: Fetch = (url, init) => fetch(url, init), token = process.env.GITHUB_TOKEN) {
    this.get = get;
    this.token = token;
  }

  private async fetch(url: string, api = false) {
    const headers: Record<string, string> = { "User-Agent": "neithly-studio-registry" };
    if (api) headers.Accept = "application/vnd.github+json";
    if (api && this.token) headers.Authorization = `Bearer ${this.token}`;
    const response = await this.get(url, { headers, signal: AbortSignal.timeout(60_000) });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
    return response;
  }

  /** Its tags, each with its commit. */
  async tags(repository: string): Promise<Tag[]> {
    const response = await this.fetch(
      `https://api.github.com/repos/${repository}/tags?per_page=100`,
      true,
    );
    if (!response) throw new Error(`No public repository ${repository}`);
    const tags = (await response.json()) as { name: string; commit: { sha: string } }[];
    return tags.map((tag) => ({ name: tag.name, commit: tag.commit.sha }));
  }

  /** The number GitHub gives `repository`, or undefined when there is no public one of that name. */
  async repositoryId(repository: string): Promise<number | undefined> {
    const response = await this.fetch(`https://api.github.com/repos/${repository}`, true);
    return response ? ((await response.json()) as { id: number }).id : undefined;
  }

  /** Whether `login` shows that they belong to the organization `owner`. */
  async isPublicMember(owner: string, login: string) {
    const response = await this.get(`https://api.github.com/orgs/${owner}/public_members/${login}`, {
      headers: { "User-Agent": "neithly-studio-registry", Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(60_000),
    });
    return response.status === 204;
  }

  /** The date of a commit, as its committer gave it. */
  async dateOf(repository: string, commit: string) {
    const response = await this.fetch(
      `https://api.github.com/repos/${repository}/commits/${commit}`,
      true,
    );
    const body = (await response?.json()) as { commit?: { committer?: { date?: string } } };
    return body?.commit?.committer?.date ?? null;
  }

  /** A file at a commit, or undefined if there is none. */
  async file(repository: string, commit: string, path: string) {
    const response = await this.fetch(
      `https://raw.githubusercontent.com/${repository}/${commit}/${path}`,
    );
    return response ? await response.text() : undefined;
  }

  /** The SHA-256 of the archive of a commit. */
  async archiveSha256(repository: string, commit: string) {
    const response = await this.fetch(archiveOf(repository, commit));
    if (!response) throw new Error(`No archive of ${repository} at ${commit}`);
    return createHash("sha256")
      .update(Buffer.from(await response.arrayBuffer()))
      .digest("hex");
  }
}

export function archiveOf(repository: string, commit: string) {
  return `https://codeload.github.com/${repository}/tar.gz/${commit}`;
}

/** Newest first, by the numbers in them (`v1.10.0` before `v1.9.2`), then by name. */
export function byVersion<T extends { name: string }>(tags: readonly T[]) {
  const numbersIn = (tag: string) => (tag.match(/\d+/g) ?? []).map(Number);
  return tags.toSorted((a, b) => {
    const [x, y] = [numbersIn(a.name), numbersIn(b.name)];
    for (let index = 0; index < Math.max(x.length, y.length); index += 1) {
      const difference = (y[index] ?? -1) - (x[index] ?? -1);
      if (difference !== 0) return difference;
    }
    return a.name.localeCompare(b.name);
  });
}

/** How many tags of a repository are read, newest first: older releases drop off the index. */
export const TAGS_READ = 30;

export interface Version {
  version: string;
  tag: string;
  commit: string;
  published: string | null;
  archive: { url: string; sha256: string };
  /** The folder of the extension in the archive, under the folder GitHub puts every file in. */
  path: string;
  kind: string;
  targets: string[];
  permissions: Record<string, string[]>;
  engines: Record<string, string>;
  /**
   * What an application type is made in, copied from `appKind` of its manifest so a card can say it
   * without installing: its family (`api`, `web`), its language, and the tools it needs. Absent for
   * a module, and for an index built before they were published: a reader takes them as unknown.
   */
  family?: string;
  language?: string;
  tools?: { name: string; version: string }[];
  revoked: boolean;
  verified: boolean;
  /** The addresses a page shows, each pinned to the commit of the version. */
  docs: {
    icon: string | null;
    banner: string | null;
    screenshots: string[];
    readme: string | null;
    changelog: string | null;
    /** The README in other languages, by their code (`fr`). */
    locales: Record<string, string>;
  };
}

export interface Listed {
  /** `owner/name`, as the manifest says it. */
  id: string;
  /** `owner--name`: the folder, the package and the id of the extension in the tool. */
  key: string;
  kind: string;
  name: string;
  description: string | null;
  /** The description in other languages, by their code (`fr`); the console says it in its own. */
  descriptions: Record<string, string>;
  author: string | null;
  categories: string[];
  keywords: string[];
  license: string | null;
  homepage: string | null;
  repository: string;
  /** The number GitHub gives the repository: the tool compares it with the one it reads. */
  repositoryId: number;
  path: string;
  icon: string | null;
  badges: ("official" | "verified")[];
  /** Not counted yet: the tool reports no installs. */
  installs: number | null;
  latest: string;
  versions: Version[];
}

export interface Index {
  index: 1;
  generatedAt: string;
  extensions: Listed[];
}

/** The owners whose extensions are the tool's own. */
export const OFFICIAL = new Set(["neithly-com"]);

function raw(repository: string, commit: string, folder: string, file: unknown) {
  if (typeof file !== "string") return null;
  return `https://raw.githubusercontent.com/${repository}/${commit}/${folder ? `${folder}/` : ""}${file}`;
}

/**
 * The index of every entry, from the releases of its repository. A version is read once: the one
 * a previous index holds at the same commit is kept as it is (its archive is not downloaded
 * again). The first release that carries a version is the one listed for it.
 */
export async function buildIndex(
  entries: Read[],
  github: GitHub,
  previous: Index | undefined,
  log: (line: string) => void = console.log,
): Promise<Index> {
  const known = new Map<string, Version>();
  for (const extension of previous?.extensions ?? []) {
    for (const version of extension.versions) {
      known.set(`${extension.repository}@${version.commit}:${extension.path}`, version);
    }
  }
  const extensions: Listed[] = [];
  for (const { owner, name, entry } of entries) {
    const versions: Version[] = [];
    const manifests = new Map<string, Record<string, unknown>>();
    let tags: Tag[];
    try {
      // The repository at this name is the one the entry was made for, not one made since.
      const live = await github.repositoryId(entry.repository);
      if (live !== entry.repositoryId) {
        throw new Error(`${entry.repository} is not the repository ${entry.repositoryId} of this entry`);
      }
      tags = byVersion(await github.tags(entry.repository)).slice(0, TAGS_READ);
    } catch (error) {
      log(`${owner}/${name}: ${(error as Error).message}`);
      continue;
    }
    // Oldest first: the first release of a version is the one listed.
    for (const tag of tags.toReversed()) {
      const folder = entry.path;
      let text: string | undefined;
      try {
        text = await github.file(
          entry.repository,
          tag.commit,
          `${folder ? `${folder}/` : ""}extension.json`,
        );
      } catch (error) {
        log(`${owner}/${name}@${tag.name}: ${(error as Error).message}`);
        continue;
      }
      if (text === undefined) continue;
      let manifest: Record<string, unknown>;
      try {
        manifest = JSON.parse(text) as Record<string, unknown>;
      } catch {
        log(`${owner}/${name}@${tag.name}: extension.json is not JSON`);
        continue;
      }
      const problems = problemsOfManifest(manifest, owner, name);
      if (problems.length > 0) {
        log(`${owner}/${name}@${tag.name}: ${problems.join("; ")}`);
        continue;
      }
      const version = manifest.version as string;
      if (versions.some((listed) => listed.version === version)) continue;
      const cached = known.get(`${entry.repository}@${tag.commit}:${folder}`);
      const docs = (manifest.docs ?? {}) as Record<string, unknown>;
      versions.push({
        version,
        tag: tag.name,
        commit: tag.commit,
        published: cached?.published ?? (await github.dateOf(entry.repository, tag.commit)),
        archive: {
          url: archiveOf(entry.repository, tag.commit),
          sha256:
            cached?.archive.sha256 ?? (await github.archiveSha256(entry.repository, tag.commit)),
        },
        path: folder,
        kind: manifest.kind as string,
        targets: (manifest.targets as string[] | undefined) ?? [],
        permissions: (manifest.permissions as Record<string, string[]> | undefined) ?? {},
        engines: (manifest.engines as Record<string, string> | undefined) ?? {},
        ...appKindFacts(manifest.appKind),
        revoked: entry.revoked?.includes(version) ?? false,
        verified: entry.verified !== undefined && inRange(version, entry.verified),
        docs: {
          icon: raw(entry.repository, tag.commit, folder, manifest.icon),
          banner: raw(entry.repository, tag.commit, folder, manifest.banner),
          screenshots: ((manifest.screenshots as string[] | undefined) ?? []).map(
            (file) => raw(entry.repository, tag.commit, folder, file)!,
          ),
          readme: raw(entry.repository, tag.commit, folder, docs.readme ?? "README.md"),
          changelog: raw(entry.repository, tag.commit, folder, docs.changelog),
          locales: Object.fromEntries(
            Object.entries((docs.locales ?? {}) as Record<string, unknown>).flatMap(([language, file]) => {
              const url = raw(entry.repository, tag.commit, folder, file);
              return url ? [[language, url]] : [];
            }),
          ),
        },
      });
      manifests.set(version, manifest);
    }
    versions.sort((a, b) => compare(b.version, a.version));
    const latest = versions.find((version) => !version.revoked);
    if (!latest) {
      log(`${owner}/${name}: no release to list`);
      continue;
    }
    // What a card shows comes from the newest version that is not revoked.
    const manifest = manifests.get(latest.version)!;
    const text = (key: string) => (typeof manifest[key] === "string" ? (manifest[key] as string) : null);
    const badges: Listed["badges"] = [];
    if (OFFICIAL.has(owner)) badges.push("official");
    if (latest.verified) badges.push("verified");
    extensions.push({
      id: manifest.id as string,
      key: `${owner}--${name}`,
      kind: latest.kind,
      name: text("name") ?? name,
      description: text("description"),
      descriptions: stringsOf(manifest.descriptions),
      author: text("author"),
      categories: (manifest.categories as string[] | undefined) ?? [],
      keywords: (manifest.keywords as string[] | undefined) ?? [],
      license: text("license"),
      homepage: text("homepage"),
      repository: entry.repository,
      repositoryId: entry.repositoryId,
      path: entry.path,
      icon: latest.docs.icon,
      badges,
      installs: null,
      latest: latest.version,
      versions,
    });
  }
  extensions.sort((a, b) => a.key.localeCompare(b.key));
  return { index: 1, generatedAt: new Date().toISOString(), extensions };
}
