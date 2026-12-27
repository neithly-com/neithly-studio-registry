import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { appKindFacts, buildIndex, GitHub, inRange, problemsOfChange, problemsOfManifest, problemsOfRemoval, readEntry, type Read } from "./registry.ts";

const entry = (text: object, file = "registry/acme/hello.json") =>
  readEntry(file, JSON.stringify(text));

describe("an entry", () => {
  it("is read from registry/<owner>/<name>.json", () => {
    assert.deepEqual(entry({ repository: "Acme/extensions", repositoryId: 7, path: "modules/hello" }), {
      owner: "acme",
      name: "hello",
      entry: { repository: "Acme/extensions", repositoryId: 7, path: "modules/hello" },
    });
  });

  it("may name a repository of another account: the id is fixed, the repository moves", () => {
    assert.deepEqual(entry({ repository: "someone/extensions", repositoryId: 8, path: "" }), {
      owner: "acme",
      name: "hello",
      entry: { repository: "someone/extensions", repositoryId: 8, path: "" },
    });
  });

  it("refuses a path out of the repository, unknown fields and a bad range", () => {
    const read = entry({ repository: "acme/x", repositoryId: 9, path: "../y", stars: 5, verified: "1.x" });
    assert.ok("problems" in read);
    assert.equal(read.problems.length, 3);
  });

  it("refuses a verified range that a later version would fall in", () => {
    const read = (verified: string) => entry({ repository: "acme/x", repositoryId: 9, path: "", verified });
    for (const verified of [">=1.0.0", ">1.0.0", ">=1.0.0 <2.0.0"]) {
      assert.ok("problems" in read(verified), verified);
    }
    for (const verified of [">=1.0.0 <=1.1.0", "<=1.1.0", "=1.0.0", "1.0.0"]) {
      assert.ok(!("problems" in read(verified)), verified);
    }
  });

  it("refuses a file elsewhere, or an owner in capitals", () => {
    assert.ok("problems" in entry({ repository: "acme/x", repositoryId: 9, path: "" }, "registry/hello.json"));
    assert.ok("problems" in entry({ repository: "Acme/x", repositoryId: 9, path: "" }, "registry/Acme/hello.json"));
  });
});

describe("a manifest", () => {
  const manifest = { manifest: 2, id: "Acme/hello", version: "1.0.0", kind: "module", name: "Hello" };

  it("is listed under the id of its entry", () => {
    assert.deepEqual(problemsOfManifest(manifest, "acme", "hello"), []);
    assert.deepEqual(problemsOfManifest(manifest, "acme", "other"), [
      "extension.json: id is acme/other, as the entry",
    ]);
  });

  it("is of manifest 2, with a version", () => {
    assert.equal(problemsOfManifest({ ...manifest, manifest: 1, version: "1" }, "acme", "hello").length, 2);
  });
});

describe("the change an entry makes", () => {
  const same = { repository: "acme/extensions", repositoryId: 1 };

  it("is a first publication from a repository of the owner of the id", () => {
    assert.deepEqual(problemsOfChange("acme", "hello", same, undefined, false), []);
    assert.deepEqual(problemsOfChange("acme", "hello", { repository: "Acme/other", repositoryId: 1 }, undefined, false), []);
    assert.equal(problemsOfChange("acme", "hello", { repository: "someone/ext", repositoryId: 1 }, undefined, false).length, 1);
  });

  it("leaves the repository of a published id as it is, whoever the owner of the repository is", () => {
    assert.deepEqual(problemsOfChange("acme", "hello", { repository: "ACME/extensions", repositoryId: 1 }, same, false), []);
    // The account acme was renamed and someone took the name: they cannot point the id at themselves.
    assert.equal(problemsOfChange("acme", "hello", { repository: "acme/hello", repositoryId: 1 }, { repository: "newacme/hello", repositoryId: 1 }, false).length, 1);
  });

  it("refuses a repository of the same name with another number, which is not the one registered", () => {
    const recreated = { repository: "acme/extensions", repositoryId: 2 };
    assert.equal(problemsOfChange("acme", "hello", recreated, same, false).length, 1);
    assert.deepEqual(problemsOfChange("acme", "hello", recreated, same, true), []);
  });

  it("lets the maintainers move an id to the repository of another account, a person's or an organization's", () => {
    assert.deepEqual(problemsOfChange("alice", "hello", { repository: "acme/hello", repositoryId: 1 }, { repository: "alice/hello", repositoryId: 1 }, true), []);
    const refused = problemsOfChange("alice", "hello", { repository: "acme/hello", repositoryId: 1 }, { repository: "alice/hello", repositoryId: 1 }, false);
    assert.equal(refused.length, 1);
    assert.match(refused[0]!, /reviewed by the maintainers/);
  });
});

describe("the id of the repository of an entry", () => {
  it("is the number GitHub gives, a whole number above 0", () => {
    for (const repositoryId of [undefined, 0, -3, 1.5, "42", null]) {
      const read = entry({ repository: "acme/x", path: "", repositoryId });
      assert.ok("problems" in read, String(repositoryId));
      assert.match((read as { problems: string[] }).problems[0]!, /repositoryId is the number GitHub gives/);
    }
    assert.ok(!("problems" in entry({ repository: "acme/x", path: "", repositoryId: 42 })));
  });
});

describe("an id whose entry was removed", () => {
  it("is taken: a new entry of it is for the maintainers, a changed one is judged as a change", () => {
    assert.equal(problemsOfRemoval("acme", "hello", undefined, true, false).length, 1);
    assert.deepEqual(problemsOfRemoval("acme", "hello", undefined, true, true), []);
    assert.deepEqual(problemsOfRemoval("acme", "hello", undefined, false, false), []);
    assert.deepEqual(problemsOfRemoval("acme", "hello", { repository: "acme/x" }, true, false), []);
  });
});

describe("a range", () => {
  it("holds each of its bounds", () => {
    assert.equal(inRange("1.4.0", ">=1.0.0 <2.0.0"), true);
    assert.equal(inRange("2.0.0", ">=1.0.0 <2.0.0"), false);
    assert.equal(inRange("1.0.0", "1.0.0"), true);
    assert.equal(inRange("1.10.0", ">1.9.0"), true);
  });
});

/** A repository on a fake GitHub: tags, each with its files. */
function fakeGitHub(tags: Record<string, { commit: string; files: Record<string, string> }>) {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    if (url.endsWith("/tags?per_page=100")) {
      return Response.json(Object.entries(tags).map(([name, tag]) => ({ name, commit: { sha: tag.commit } })));
    }
    if (/api\.github\.com\/repos\/[^/]+\/[^/]+$/.test(url)) return Response.json({ id: 42 });
    if (url.includes("/commits/")) return Response.json({ commit: { committer: { date: "2026-12-20T00:00:00Z" } } });
    const archive = /tar\.gz\/(\w+)$/.exec(url);
    if (archive) return new Response(`archive of ${archive[1]}`);
    const file = /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/(\w+)\/(.+)$/.exec(url);
    const tag = Object.values(tags).find((tag) => tag.commit === file?.[1]);
    const text = tag?.files[file?.[2] ?? ""];
    return text === undefined ? new Response("", { status: 404 }) : new Response(text);
  };
  return { github: new GitHub(get, undefined), asked };
}

const manifestAt = (version: string, more: object = {}) =>
  JSON.stringify({
    manifest: 2,
    kind: "module",
    id: "acme/hello",
    name: "Hello",
    version,
    description: "Says hello",
    targets: ["nestjs"],
    icon: "assets/icon.png",
    permissions: { routes: ["GET /hello"] },
    docs: { locales: { fr: "docs/README.fr.md" } },
    ...more,
  });

const read: Read = {
  owner: "acme",
  name: "hello",
  entry: { repository: "acme/extensions", repositoryId: 42, path: "modules/hello", verified: ">=1.1.0 <=1.1.0", revoked: ["1.2.0"] },
};

describe("the index", () => {
  const repository = {
    "v1.0.0": { commit: "a1", files: { "modules/hello/extension.json": manifestAt("1.0.0") } },
    // The same version at a later tag of the repository: the first release is listed.
    "v1.0.1": { commit: "b2", files: { "modules/hello/extension.json": manifestAt("1.0.0") } },
    "v1.1.0": { commit: "c3", files: { "modules/hello/extension.json": manifestAt("1.1.0") } },
    "v1.2.0": { commit: "d4", files: { "modules/hello/extension.json": manifestAt("1.2.0") } },
    // A release without the extension, and one whose manifest names another.
    "v0.9.0": { commit: "e5", files: {} },
    "v2.0.0": {
      commit: "f6",
      files: { "modules/hello/extension.json": manifestAt("2.0.0", { id: "someone/hello" }) },
    },
  };

  it("notes the number of the repository, and lists nothing from a repository that is not the one registered", async () => {
    const { github } = fakeGitHub(repository);
    const [hello] = (await buildIndex([read], github, undefined, () => {})).extensions;
    assert.equal(hello!.repositoryId, 42);
    const lines: string[] = [];
    const other: Read = { ...read, entry: { ...read.entry, repositoryId: 43 } };
    const index = await buildIndex([other], fakeGitHub(repository).github, undefined, (line) => lines.push(line));
    assert.deepEqual(index.extensions, []);
    assert.match(lines[0]!, /is not the repository 43 of this entry/);
  });

  it("lists each version once, from its first release, the newest first", async () => {
    const { github } = fakeGitHub(repository);
    const lines: string[] = [];
    const index = await buildIndex([read], github, undefined, (line) => lines.push(line));
    const [hello] = index.extensions;
    assert.deepEqual(
      hello!.versions.map((version) => [version.version, version.tag]),
      [
        ["1.2.0", "v1.2.0"],
        ["1.1.0", "v1.1.0"],
        ["1.0.0", "v1.0.0"],
      ],
    );
    assert.deepEqual(lines, ["acme/hello@v2.0.0: extension.json: id is acme/hello, as the entry"]);
  });

  it("offers the newest version not revoked, with its badges and addresses", async () => {
    const { github } = fakeGitHub(repository);
    const [hello] = (await buildIndex([read], github, undefined, () => {})).extensions;
    assert.equal(hello!.key, "acme--hello");
    assert.equal(hello!.latest, "1.1.0");
    assert.deepEqual(hello!.badges, ["verified"]);
    assert.equal(hello!.icon, "https://raw.githubusercontent.com/acme/extensions/c3/modules/hello/assets/icon.png");
    const [revoked, latest] = hello!.versions;
    assert.equal(revoked!.revoked, true);
    assert.equal(latest!.verified, true);
    assert.equal(latest!.archive.url, "https://codeload.github.com/acme/extensions/tar.gz/c3");
    assert.equal(latest!.archive.sha256, createHash("sha256").update("archive of c3").digest("hex"));
    assert.equal(latest!.docs.readme, "https://raw.githubusercontent.com/acme/extensions/c3/modules/hello/README.md");
    assert.deepEqual(latest!.docs.locales, {
      fr: "https://raw.githubusercontent.com/acme/extensions/c3/modules/hello/docs/README.fr.md",
    });
  });

  it("lists the descriptions in other languages of the newest version offered", async () => {
    const { github } = fakeGitHub({
      "v1.0.0": {
        commit: "a1",
        files: {
          "modules/hello/extension.json": manifestAt("1.0.0", {
            descriptions: { fr: "Dit bonjour", de: 3 },
          }),
        },
      },
    });
    const [hello] = (await buildIndex([read], github, undefined, () => {})).extensions;
    assert.deepEqual(hello!.descriptions, { fr: "Dit bonjour" });
  });

  it("lists no description in another language when the manifest has none", async () => {
    const { github } = fakeGitHub(repository);
    const [hello] = (await buildIndex([read], github, undefined, () => {})).extensions;
    assert.deepEqual(hello!.descriptions, {});
  });

  it("downloads no archive a previous index already holds", async () => {
    const first = fakeGitHub(repository);
    const previous = await buildIndex([read], first.github, undefined, () => {});
    const again = fakeGitHub(repository);
    const index = await buildIndex([read], again.github, previous, () => {});
    assert.deepEqual(again.asked.filter((url) => url.includes("codeload")), []);
    assert.deepEqual(index.extensions, previous.extensions);
  });

  it("leaves out an entry with no release", async () => {
    const { github } = fakeGitHub({});
    const lines: string[] = [];
    const index = await buildIndex([read], github, undefined, (line) => lines.push(line));
    assert.deepEqual(index.extensions, []);
    assert.deepEqual(lines, ["acme/hello: no release to list"]);
  });
});

describe("what an application type is made in", () => {
  const kind = (more: object = {}) =>
    JSON.stringify({
      manifest: 2,
      kind: "app-kind",
      id: "acme/hello",
      name: "Hello",
      version: "1.0.0",
      appKind: {
        family: "api",
        language: "python",
        toolchain: [
          { name: "python", version: "3.13.18", downloads: {} },
          { name: "uv", version: "0.14.0", downloads: {} },
        ],
      },
      ...more,
    });
  const build = async (files: Record<string, string>) => {
    const { github } = fakeGitHub({ "v1.0.0": { commit: "a1", files } });
    const [hello] = (await buildIndex([read], github, undefined, () => {})).extensions;
    return hello!.versions[0]!;
  };

  it("copies the family, the language and the tools, and nothing else of the toolchain", async () => {
    const version = await build({ "modules/hello/extension.json": kind() });
    assert.equal(version.family, "api");
    assert.equal(version.language, "python");
    assert.deepEqual(version.tools, [
      { name: "python", version: "3.13.18" },
      { name: "uv", version: "0.14.0" },
    ]);
  });

  it("leaves them out for a module, and for an application type that gives none", async () => {
    const module = await build({ "modules/hello/extension.json": manifestAt("1.0.0") });
    assert.deepEqual([module.family, module.language, module.tools], [undefined, undefined, undefined]);
    const bare = await build({
      "modules/hello/extension.json": kind({ appKind: { family: "web", language: "typescript" } }),
    });
    assert.deepEqual([bare.family, bare.language, bare.tools], ["web", "typescript", undefined]);
    assert.equal("tools" in bare, false);
  });

  it("takes only what is well formed", () => {
    assert.deepEqual(appKindFacts("api"), {});
    assert.deepEqual(appKindFacts({ family: 3, language: ["x"], toolchain: [{ name: "uv" }, null, "uv"] }), {});
  });
});
