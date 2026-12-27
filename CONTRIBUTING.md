# Contributing

Follow the [source build](docs/getting-started/installation.md#build-from-source). A **stage** is a TSX program that defines a desktop. Start with an [example](examples) and the [architecture guide](docs/guide/architecture.md).

## Checks

Choose the checks for the code you changed. Include the result and a way to reproduce the change in your pull request.

**Compositor.** Follow [.clang-format](.clang-format). See the [rendering notes](docs/DESIGN.md) for threading and damage tracking.

```sh
ninja -C build/meson
meson test -C build/meson
```

**SDK and stages.** Use strict TypeScript and the [examples formatter settings](examples/.prettierrc.json).

```sh
npm --prefix sdk test
./sdk/node_modules/.bin/tsc -p examples/tsconfig.json --noEmit
```

**Rendering.** Try the affected stage in a nested session. For a repeatable test, pair it with an input script.

```sh
tests/headless.sh examples/hypr.tsx tests/hypr.drive
```

Inspect the screenshots and log in the printed directory. Check that the intended windows appeared and that no frames differed from a full redraw.

## Documentation

Edit the Markdown under [docs](docs). Add new pages to [the navigation](docs/.vitepress/pages.ts). The same list drives search and the plain-text exports.

```sh
npm --prefix docs ci
npm --prefix docs run build
npm --prefix docs run preview
```

For live edits use `npm --prefix docs run dev`. The production build also generates `/index.md`, each page's `.md` URL, `/llms.txt`, `/llms-full.txt` and `/search.json`.

[Build and publish documentation](.github/workflows/docs.yml) deploys changes on `master` to [proscenium.isotopy.xyz](https://proscenium.isotopy.xyz/). It uses the Proscenium repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. If either secret is missing, the workflow saves the site as an artifact. Set the missing secret and rerun the workflow to publish.

To deploy from a checkout with an authenticated Wrangler session, run this after installing the docs dependencies.

```sh
npm --prefix docs run deploy
```
