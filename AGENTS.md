# AGENTS.md

Guidance for coding agents. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: it has the setup, the commands and the rules for pull requests. This file adds what an agent needs to change the code safely.

## The core constraint

The glass must bend live DOM, and no browser lets WebGL read live DOM. Refraction is therefore delivered through SVG filters, not a WebGL scene.

1. **One optical model.** Each glass shape is a signed distance field, and shapes in a group merge with a smooth union. The field produces displacement, highlight and coverage maps, cached until the shape changes. A WebGL2 shader draws them; the plain functions in `src/maps.ts` are the reference and the fallback, so change both together.
2. **Two delivery paths for the same maps.**
   - Chromium: `backdrop-filter: url(#filter)` bends the real backdrop.
   - WebKit drops `backdrop-filter: url()` ([bug 245510](https://bugs.webkit.org/show_bug.cgi?id=245510)). The glass filters a clipped DOM clone of the content marked with `GlassBackdrop`, patched from `MutationObserver` records and kept in line by a scroll-driven animation.
3. **Fallback.** Frost, used when a path fails in a way script can observe, under reduced transparency, or when the host forces it. It is a last resort, not an acceptable default for WebKit. Forced colours get a solid surface.

## Rules

- Choose the delivery path by feature detection, never by user-agent string.
- No `window` or `document` access at import time: the package must be safe to server-render.
- No runtime dependencies. React is a peer dependency.
- The maths (distance field, maps, motion) is plain functions with no React imports. Components are a thin layer over it.
- Styles are one plain CSS file.
- Controls on the glass are real HTML: focusable, keyboard-operable, with native semantics. Copies and glass layers stay hidden from assistive technology and unfocusable.
- Motion respects `prefers-reduced-motion`.
- Look at every visual change in both Chromium and WebKit, and say which browsers you checked.
- `experiments` in `src/steps.ts` and the loupe's internal overrides are instruments, not public API. Do not export them.
- Use the terms in [GLOSSARY.md](GLOSSARY.md).

Raise architectural choices in an issue before writing code. That includes adding a dependency, a second package or a second renderer, and changing the public API.

The issue tracker and its triage labels are described in [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).
