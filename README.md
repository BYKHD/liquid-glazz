# liquid-glazz

A React library that reproduces Apple's Liquid Glass material on the web. Put glass controls over your own live page, such as a sticky button bar, and the glass bends the content scrolling beneath it. Nearby controls melt into one shape, and every control stays a real HTML element.

![A glass tab bar over a web page, with a loupe held over one tab](https://raw.githubusercontent.com/BYKHD/liquid-glazz/main/.github/tab-bar.jpg)

## Install

```sh
pnpm add liquid-glazz
# or
npm install liquid-glazz
# or
yarn add liquid-glazz
```

`pnpm add liquid-glazz@beta` installs the latest snapshot of the `develop` branch, whose API may change.

React 18 or later is a peer dependency. There are no runtime dependencies.

## Use

```tsx
import { Glass, GlassBackdrop, GlassGroup } from "liquid-glazz";
import "liquid-glazz/style.css";

export function Page() {
  return (
    <>
      <GlassBackdrop asChild>
        <main style={{ background: "white" }}>Your page</main>
      </GlassBackdrop>
      <GlassGroup asChild>
        <nav aria-label="Toolbar" style={{ position: "fixed", bottom: 24, left: 24, display: "flex", gap: 4 }}>
          <Glass asChild>
            <button type="button" style={{ padding: "16px 24px", border: 0, borderRadius: 999 }}>Back</button>
          </Glass>
          <Glass asChild>
            <button type="button" style={{ padding: "16px 24px", border: 0, borderRadius: 999 }}>Share</button>
          </Glass>
        </nav>
      </GlassGroup>
    </>
  );
}
```

- `GlassBackdrop` marks the content the glass may bend. It must paint an opaque background. Style it by class, not by `#id`.
- `GlassGroup` is one piece of glass, and each `Glass` inside it is one control.
- `GlassLoupe` is clear glass over a single control, shown while you hold it, for tab bars, sliders and switches.

The full guide, every prop and worked examples are in the docs, which run locally:

```sh
git clone https://github.com/BYKHD/liquid-glazz.git
cd liquid-glazz
pnpm install
pnpm storybook
```

Then open `http://localhost:6006`. The stories load their photos from Unsplash, so they need a network connection.

## Browser support

Safari 26 or later (macOS and iOS), or a current Chromium browser. Firefox is not a target.

Known limits:

- **Safari** cannot bend the page directly, so the glass filters a copy of the content you mark. That content is rendered twice, and iframes do not mirror into the copy.
- **Safari** does not report reduced transparency. Use `deliveryPath="frost"` to offer it yourself.
- **Chromium** hides the page from the glass when an ancestor of the group has `filter`, `opacity` below 1, a mask, `clip-path` or `mix-blend-mode`.
- The result is close to Apple's glass, not identical.

Reduced transparency (where the browser reports it) shows frost, and forced colours show a solid surface. The package is safe to server-render: the first paint is frost, and refraction starts on the client.

## Versioning

Until 1.0, a breaking change is a **minor** release and everything else is a **patch**. `^0.1.0` therefore never installs a breaking change.

**What counts as breaking:** a change to the exports, their props and default types; the DOM you can rely on (`asChild`, and the element a ref points at); the `liquid-glazz/style.css` entry point; or the documented custom properties `--glass-loupe-magnify` and `--glass-loupe-shadow`.

**What does not:** the look (bend, frost, highlight and default tuning), the other `--glass-*` custom properties, and class names. These changes are listed in the changelog.

**1.0 ships when** the supported browsers, member limits and known differences are recorded, every public prop has been reviewed with no breaking change planned, known bugs in the API are fixed, the visual suite passes in CI, and at least one real product has used a beta.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/BYKHD/liquid-glazz/blob/develop/CONTRIBUTING.md).

## Licence

[MIT](https://github.com/BYKHD/liquid-glazz/blob/main/LICENSE)

Thanks to [Glisse](https://github.com/0kzh/glisse) and [OpenGlass](https://github.com/naturaldesignapp/openglass), whose published work informed the Safari technique.

Not affiliated with or endorsed by Apple. Liquid Glass is Apple's name for its design material.
