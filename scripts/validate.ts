// Checks the entries a pull request adds or changes (all of them with no argument), and writes for
// the next step of the Action the release of each to check with `neithly-studio extension check`.
import { appendFile } from "node:fs/promises";
import { entryFiles, readEntries } from "./entries.ts";
import { byVersion, GitHub, problemsOfManifest } from "./registry.ts";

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
const listed = new Set(entries.map((each) => `${each.owner}/${each.name}`.toLowerCase()));
const releases: { id: string; repository: string; tag: string; commit: string; path: string }[] = [];

for (const { owner, name, entry } of entries) {
  if (!changed.has(`registry/${owner}/${name}.json`)) continue;
  const id = `${owner}/${name}`;
  try {
    if (author && !maintainer && author !== owner && !(await github.isPublicMember(owner, author))) {
      problems.push(`${id}: ${author} is not ${owner}, nor a public member of it`);
      continue;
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
    const found = problemsOfManifest(JSON.parse(text), owner, name, listed);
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
