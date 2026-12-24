import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readEntry, type Read } from "./registry.ts";

/** Every file under registry/, as its path from the root of this repository. */
export async function entryFiles(root = ".") {
  const files: string[] = [];
  for (const owner of await readdir(join(root, "registry"), { withFileTypes: true })) {
    if (!owner.isDirectory()) {
      files.push(`registry/${owner.name}`);
      continue;
    }
    for (const file of await readdir(join(root, "registry", owner.name))) {
      files.push(`registry/${owner.name}/${file}`);
    }
  }
  return files.sort();
}

/** The entries of `files`, and the problems of those refused. */
export async function readEntries(files: string[], root = ".") {
  const entries: Read[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const read = readEntry(file, await readFile(join(root, file), "utf8"));
    if ("problems" in read) problems.push(...read.problems);
    else entries.push(read);
  }
  // One folder of one repository is one extension: listed twice, it would be two.
  const seen = new Map<string, string>();
  for (const { owner, name, entry } of entries) {
    const where = `${entry.repository.toLowerCase()}:${entry.path}`;
    const first = seen.get(where);
    if (first) problems.push(`${owner}/${name}: ${entry.repository}/${entry.path} is ${first} already`);
    else seen.set(where, `${owner}/${name}`);
  }
  // A replacement the registry does not list is a dead link in every card that shows it.
  const listed = new Set(entries.map(({ owner, name }) => `${owner}/${name}`));
  for (const { owner, name, entry } of entries) {
    const target = entry.maintenance?.replacedBy;
    if (target !== undefined && !listed.has(target)) {
      problems.push(`${owner}/${name}: maintenance.replacedBy ${target} is not listed`);
    }
  }
  return { entries, problems };
}
