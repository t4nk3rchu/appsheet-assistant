# Development

Build, test and release notes for AppSheet Copilot. For using the add-on, see
[`README.md`](./README.md).

## Tech stack

- TypeScript, React
- [Vite](https://vitejs.dev/) + [`vite-plugin-web-extension`](https://github.com/aklinker1/vite-plugin-web-extension)
- [`webextension-polyfill`](https://github.com/mozilla/webextension-polyfill) (all extension API access goes through `browser.*`)
- [`fflate`](https://github.com/101arrowz/fflate) for reading uploaded `.zip` skill packages (no `eval`)
- [Vitest](https://vitest.dev/) for unit tests
- [`web-ext`](https://github.com/mozilla/web-ext) for linting, packaging and AMO submission

## Building

Requires Node.js 22.

```bash
npm install
npm run build:firefox   # production build → dist/
npm run dev             # watch build + launches Firefox via web-ext
npm run lint:ext        # lint the built extension in dist/
```

The build output in `dist/` is the extension; `dist/manifest.json` sits at its root.
To try a build, open `about:debugging#/runtime/this-firefox` → **Load Temporary
Add-on…** → pick `dist/manifest.json`.

> **Windows:** the scripts set `TARGET` inline (`TARGET=firefox vite build`), which only
> works in a POSIX shell. Run them from **Git Bash** or WSL, or in PowerShell:
> `$env:TARGET="firefox"; npx vite build`.

The manifest `description` must be 132 characters or fewer, or the build fails.

## Testing

```bash
npm test          # vitest run
npx tsc --noEmit  # type-check
```

## Releasing

1. Bump `version` in both `package.json` and `src/manifest.ts`, and commit.
2. Push a matching tag:

   ```bash
   git tag v1.3.1 && git push origin v1.3.1
   ```

[`.github/workflows/release.yml`](./.github/workflows/release.yml) then runs the tests,
builds, fails if the tag doesn't match the built manifest version, and attaches
`appsheet-copilot-<version>-firefox.zip` to a GitHub Release.

If the repository secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` are set (from
https://addons.mozilla.org/developers/addon/api/key/, on an account that owns the
add-on), it also submits the Firefox build as a new version of the public AMO listing,
with the source code attached for review. It doesn't wait for review; the version goes
live, and users auto-update, once Mozilla approves it. AMO accepts each version number
once, so never re-tag a version — bump it instead. The listing's description and
privacy text are edited by hand in the AMO Developer Hub.

## AMO source review

The code is bundled and minified, so AMO reviewers get the source archive plus these
build steps: `npm install` then `npm run build:firefox` produces `dist/`. The manifest
sets `strict_min_version: 142` (the floor for `data_collection_permissions`) and
declares that the optional AI features transmit app structure to the provider the
user configures.

## Icons

`public/icons/icon48.png` and `icon128.png` are a magic-wand-and-sparkles mark on an
AppSheet-green rounded square. They live under `public/` because Vite copies that
directory verbatim into the build root, so the manifest's `icons/icon48.png` paths
resolve.
