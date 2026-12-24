import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { readEntries } from "./entries.ts";
import { buildIndex, GitHub, inRange, problemsOfManifest, readEntry, type Read } from "./registry.ts";

const entry = (text: object, file = "registry/acme/hello.json") =>
  readEntry(file, JSON.stringify(text));

describe("an entry", () => {
  it("is read from registry/<owner>/<name>.json", () => {
    assert.deepEqual(entry({ repository: "Acme/extensions", path: "modules/hello" }), {
      owner: "acme",
      name: "hello",
      entry: { repository: "Acme/extensions", path: "modules/hello" },
    });
  });

  it("names a repository of its owner only", () => {
    assert.deepEqual(entry({ repository: "someone/extensions", path: "" }), {
      problems: ["registry/acme/hello.json: someone/extensions is not a repository of acme"],
    });
  });

  it("refuses a path out of the repository, unknown fields and a bad range", () => {
    const read = entry({ repository: "acme/x", path: "../y", stars: 5, verified: "1.x" });
    assert.ok("problems" in read);
    assert.equal(read.problems.length, 3);
  });

  it("refuses a file elsewhere, or an owner in capitals", () => {
    assert.ok("problems" in entry({ repository: "acme/x", path: "" }, "registry/hello.json"));
    assert.ok("problems" in entry({ repository: "Acme/x", path: "" }, "registry/Acme/hello.json"));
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
  entry: { repository: "acme/extensions", path: "modules/hello", verified: ">=1.1.0", revoked: ["1.2.0"] },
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

describe("the maintenance of an extension", () => {
  const unmaintained = { status: "unmaintained", message: "Use Magic Link.", replacedBy: "acme/magic", since: "2026-12-03" };

  it("is read from an entry, and refused when it is not well formed", () => {
    assert.ok("entry" in entry({ repository: "acme/x", path: "", maintenance: unmaintained })!);
    const bad = entry({ repository: "acme/x", path: "", maintenance: { status: "gone", replacedBy: "Magic", since: "yesterday", other: 1 } });
    assert.ok("problems" in bad);
    assert.equal(bad.problems.length, 4);
    assert.ok("problems" in entry({ repository: "acme/x", path: "", maintenance: { status: "unmaintained", replacedBy: "acme/hello" } }));
  });

  it("is read from the manifest of a release, and refused when it is not well formed", () => {
    assert.deepEqual(problemsOfManifest(JSON.parse(manifestAt("1.0.0", { maintenance: unmaintained })), "acme", "hello"), []);
    assert.equal(problemsOfManifest(JSON.parse(manifestAt("1.0.0", { maintenance: { status: "x" } })), "acme", "hello").length, 1);
  });

  it("is listed with who said it; the registry wins over the author", async () => {
    const repository = {
      "v1.0.0": { commit: "a1", files: { "modules/hello/extension.json": manifestAt("1.0.0", { maintenance: unmaintained }) } },
    };
    const { github } = fakeGitHub(repository);
    const author = { ...read, entry: { repository: "acme/extensions", path: "modules/hello" } };
    const [byAuthor] = (await buildIndex([author], github, undefined, () => {})).extensions;
    assert.deepEqual(byAuthor!.maintenance, { ...unmaintained, by: "author" });
    const registry = { ...author, entry: { ...author.entry, maintenance: { status: "unmaintained" as const, message: "No answer." } } };
    const [byRegistry] = (await buildIndex([registry], github, undefined, () => {})).extensions;
    assert.deepEqual(byRegistry!.maintenance, { status: "unmaintained", message: "No answer.", by: "registry" });
  });

  it("says nothing when nobody did, and hints at a release older than a year", async () => {
    const { github } = fakeGitHub({ "v1.0.0": { commit: "a1", files: { "modules/hello/extension.json": manifestAt("1.0.0") } } });
    const [hello] = (await buildIndex([{ ...read, entry: { repository: "acme/extensions", path: "modules/hello" } }], github, undefined, () => {})).extensions;
    assert.equal(hello!.maintenance, null);
    // The fake GitHub dates every commit 2026-12-20: recent.
    assert.deepEqual(hello!.signals, { lastRelease: "2026-12-20T00:00:00Z", stale: false });
  });

  it("refuses a replacement the registry does not list", async () => {
    const text = JSON.stringify({ repository: "acme/x", path: "", maintenance: unmaintained });
    const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const root = await mkdtemp(`${tmpdir()}/registry-`);
    await mkdir(`${root}/registry/acme`, { recursive: true });
    await writeFile(`${root}/registry/acme/old.json`, text);
    const { problems } = await readEntries(["registry/acme/old.json"], root);
    assert.deepEqual(problems, ["acme/old: maintenance.replacedBy acme/magic is not listed"]);
  });
});
