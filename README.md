# neithly-studio-registry

The registration repository of the No:Code extensions marketplace (ADR 0051 of
[neithly-studio](https://github.com/neithly-com/neithly-studio)). It holds no code of an
extension: each entry points to a folder of a public GitHub repository, and an Action lists the
releases of that folder in one file,
**[index.json](https://neithly-com.github.io/neithly-studio-registry/index.json)**, which the tool reads to
show its marketplace.

## List an extension

1. Publish the extension in a public repository of yours: an `extension.json` of manifest 2 whose
   `id` is `<owner>/<name>`, the owner being the owner of the repository. Check it with
   `neithly-studio extension check <folder>`.
2. Tag a release of the repository (`v1.0.0`). Only tagged commits are listed.
3. Open a pull request here that adds `registry/<owner>/<name>.json`, in lowercase:

   ```json
   {
     "repository": "<owner>/<repository>",
     "path": "modules/<name>"
   }
   ```

   `path` is the folder of the extension in the repository, `""` for its root.

The **Validate** Action checks the entry (you are the owner, or a public member of the
organization), reads `extension.json` at your latest release, and runs `neithly-studio extension check` on
it. Once merged, the extension appears in `index.json` within the hour.

## Releases

Each hour, the **Index** Action reads the last 30 tags of each repository. A version is listed from
the first release that carries it, pinned to its commit, with the SHA-256 of the archive the tool
downloads. A release of a repository can ask for a rebuild at once:

```sh
gh api repos/neithly-com/neithly-studio-registry/dispatches -f event_type=extension-released
```

## Maintainers

- `"verified": ">=1.0.0 <2.0.0"` in an entry: the versions checked by hand. Given by the
  maintainers only.
- `"revoked": ["1.2.0"]`: versions taken back. Still listed, never offered.
- `"maintenance": { "status": "unmaintained", "message": "…", "replacedBy": "<owner>/<name>", "since": "2026-12-24" }`
  in an entry: said by the maintainers when the author no longer answers. It wins over the same
  block an author writes in `extension.json`. `replacedBy` must be listed here. Lifted by removing it.
- The extensions of `neithly-com` carry the badge `official`.

## index.json

```jsonc
{
  "index": 1,
  "generatedAt": "2026-12-20T20:00:00.000Z",
  "extensions": [
    {
      "id": "neithly-com/basic-auth",
      "key": "neithly-com--basic-auth", // its folder, package and id in the tool
      "kind": "module",
      "name": "Basic Auth",
      "description": "…",
      "author": "neithly-com",
      "categories": ["auth"],
      "keywords": ["auth", "login"],
      "license": "MIT",
      "homepage": null,
      "repository": "neithly-com/neithly-studio-extensions",
      "path": "modules/basic-auth",
      "icon": "https://raw.githubusercontent.com/…/assets/icon.png",
      "badges": ["official", "verified"],
      "installs": null, // not counted yet
      "latest": "1.1.0", // the newest version not revoked
      "maintenance": null, // or { status, message?, replacedBy?, since?, by: "author" | "registry" }
      "signals": { "lastRelease": "2026-12-20T19:00:00Z", "stale": false }, // a hint (no release for 365 days), never a declaration
      "versions": [
        {
          "version": "1.1.0",
          "tag": "v1.3.0",
          "commit": "…",
          "published": "2026-12-20T19:00:00Z",
          "archive": { "url": "https://codeload.github.com/…/tar.gz/<commit>", "sha256": "…" },
          "path": "modules/basic-auth",
          "kind": "module",
          "targets": ["nestjs"],
          "permissions": { "tables": ["…"], "routes": ["POST /auth/login"], "env": ["…"] },
          "engines": { "plan": "1" },
          "revoked": false,
          "verified": true,
          "docs": { "icon": "…", "banner": null, "screenshots": [], "readme": "…", "changelog": null, "locales": { "fr": "…" } }
        }
      ]
    }
  ]
}
```

## Licence

[BSD Zero Clause](LICENSE) (`0BSD`) for every file here. An extension listed keeps the licence of its
own repository.

## Develop

Node 24 runs the scripts as they are, with no dependency: `npm test`,
`node scripts/validate.ts [registry/<owner>/<name>.json…]`, `node scripts/build-index.ts`
(writes `site/index.json`).
