# liquid-glazz

## 0.1.1

### Patch Changes

- f4350bf: Safari no longer pauses when a glass button is pressed or released: the copy path waits for the GPU and encodes a motion's steps without holding up the page.
- 53b4313: A dragged loupe flattens as it speeds up and grows tall as it stops in both directions, as Apple's does on iOS 27.0. A drag to the left used to do the opposite.
- 19fbcc8: Server-rendering `GlassGroup` or `GlassLoupe` on React 18 no longer warns about `useLayoutEffect`.
- 53b4313: Capsules ease from their round ends into their long sides, as Apple's do on iOS 27.0, and light glass has a finer dark outline over bright pages.
- 53b4313: A loupe's `bevel`, the default bend, is about half as strong, as Apple's held slider knob is on iOS 27.0. The docs now give `heldScale={[1.53, 1.55]}` for a slider knob.
- 53b4313: `GlassLoupe` takes `split={false}` to turn off the colour split at its held rim, and `--glass-loupe-shadow` to replace its shadow. The docs now recommend `bend="fold"` and `heldScale={[1.57, 1.6]}` for a switch thumb, as measured on iOS 27.0.
- 53b4313: `GlassGroup` takes a `tint`: any CSS colour, one per group, for a main action. As on Apple's tinted glass, the colour follows how bright the page beneath is, and the page shows faintly through.

## 0.1.0

### Minor Changes

- 43dfd11: First release: `GlassBackdrop`, `GlassGroup`, `Glass` and `GlassLoupe`.
