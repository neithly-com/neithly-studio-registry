// Writes site/index.json from every entry and the releases of its repository. The index already
// published is read first, so that an archive is downloaded once per version.
import { mkdir, writeFile } from "node:fs/promises";
import { entryFiles, readEntries } from "./entries.ts";
import { buildIndex, GitHub, type Index } from "./registry.ts";

const PUBLISHED = process.env.PUBLISHED_INDEX ?? "https://neithly-com.github.io/neithly-studio-registry/index.json";

let previous: Index | undefined;
try {
  const response = await fetch(PUBLISHED, { signal: AbortSignal.timeout(30_000) });
  if (response.ok) previous = (await response.json()) as Index;
} catch (error) {
  console.log(`No index published yet: ${(error as Error).message}`);
}

const { entries, problems } = await readEntries(await entryFiles());
for (const problem of problems) console.log(`::warning::${problem}`);
const index = await buildIndex(entries, new GitHub(), previous, (line) => console.log(`::warning::${line}`));
await mkdir("site", { recursive: true });
await writeFile("site/index.json", `${JSON.stringify(index, null, 2)}\n`);
console.log(`${index.extensions.length} extension(s) listed`);
