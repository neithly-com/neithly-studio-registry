// Checks the entries a pull request adds or changes (all of them with no argument), and writes for
// the next step of the Action the release of each to check with `neithly-studio extension check`.
import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";
import { entryFiles, readEntries } from "./entries.ts";
import { byVersion, type Entry, GitHub, problemsOfChange, problemsOfManifest, problemsOfRemoval } from "./registry.ts";

const all = await entryFiles();
const asked = process.argv.slice(2).filter((file) => file.startsWith("registry/"));
const { entries, problems } = await readEntries(all);
const changed = asked.length > 0 ? new Set(asked) : new Set(all);
const github = new GitHub();
// Who opens the pull request speaks for the owner of the entry: themselves, or an organization they
// are a public member of. The maintainers of this repository may add any: a pull request from a
// branch of this repository, not of a fork, comes from someone who can push here.
const author = process.env.PR_AUTHOR?.toLowerCase();
const maintainer =
  process.env.PR_FROM_HERE === "true" ||
  ["OWNER", "MEMBER", "COLLABORATOR"].includes(process.env.PR_ASSOCIATION ?? "");
// The entry as the base of the pull request had it (the first parent of the merge the Action checks
// out), to tell a first publication from a move. Nothing outside a pull request.
const base = process.env.PR_AUTHOR ? "HEAD^1" : undefined;
async function previousEntry(owner: string, name: string) {
  if (base === undefined) return undefined;
  const file = `registry/${owner}/${name}.json`;
  let text: string;
  try {
    text = (await promisify(execFile)("git", ["show", `${base}:${file}`])).stdout;
  } catch (error) {
    // Only a file the base does not have is a first publication: any other failure must not pass for it.
    if (/does not exist|exists on disk, but not in/.test(String((error as { stderr?: string }).stderr))) {
      return undefined;
    }
    throw error;
  }
  // As it was written, even before `repositoryId` was required: an entry without it differs from
  // one with it, which is a change for the maintainers.
  try {
    return JSON.parse(text) as Pick<Entry, "repository" | "repositoryId">;
  } catch {
    return undefined;
  }
}
/** Whether the history of this repository holds a deletion of the entry of an id. */
async function wasRemoved(owner: string, name: string) {
  const { stdout } = await promisify(execFile)("git", [
    "log", "--diff-filter=D", "--format=%H", "-1", base!, "--", `registry/${owner}/${name}.json`,
  ]);
  return stdout.trim() !== "";
}
const releases: { id: string; repository: string; tag: string; commit: string; path: string }[] = [];

for (const { owner, name, entry } of entries) {
  if (!changed.has(`registry/${owner}/${name}.json`)) continue;
  const id = `${owner}/${name}`;
  try {
    if (author && !maintainer && author !== owner && !(await github.isPublicMember(owner, author))) {
      problems.push(`${id}: ${author} is not ${owner}, nor a public member of it`);
      continue;
    }
    const live = await github.repositoryId(entry.repository);
    if (live !== entry.repositoryId) {
      problems.push(`${id}: repositoryId is ${entry.repositoryId}, GitHub says ${live ?? "no public repository"} for ${entry.repository}`);
      continue;
    }
    // Only an entry a pull request touches has a change to judge.
    if (base !== undefined) {
      // An entry that was removed leaves its id taken: a new file of that id is for the maintainers.
      const previous = await previousEntry(owner, name);
      const removal = problemsOfRemoval(owner, name, previous, previous ? false : await wasRemoved(owner, name), maintainer);
      const change = [...removal, ...problemsOfChange(owner, name, entry, previous, maintainer)];
      if (change.length > 0) {
        problems.push(...change);
        continue;
      }
    }
    const [latest] = byVersion(await github.tags(entry.repository));
    if (!latest) {
      problems.push(`${id}: ${entry.repository} has no release (tag) yet`);
      continue;
    }
    const text = await github.file(
      entry.repository,
      latest.commit,
      `${entry.path ? `${entry.path}/` : ""}extension.json`,
    );
    if (text === undefined) {
      problems.push(`${id}: no extension.json in ${entry.path || "the root"} at ${latest.name}`);
      continue;
    }
    const found = problemsOfManifest(JSON.parse(text), owner, name);
    if (found.length > 0) {
      problems.push(...found.map((problem) => `${id}@${latest.name}: ${problem}`));
      continue;
    }
    releases.push({ id, repository: entry.repository, tag: latest.name, commit: latest.commit, path: entry.path });
  } catch (error) {
    problems.push(`${id}: ${(error as Error).message}`);
  }
}

// A file asked for that is gone is a removal: nothing to check.
for (const problem of problems) console.log(`::error::${problem}`);
for (const release of releases) console.log(`${release.id}: ${release.repository}@${release.tag}`);
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, `releases=${JSON.stringify(releases)}\n`);
}
process.exit(problems.length > 0 ? 1 : 0);
