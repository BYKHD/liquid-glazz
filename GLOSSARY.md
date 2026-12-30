# Liquid Glass for the web

The language of a React library that reproduces Apple's Liquid Glass material over live page content.

## Language

**Glass group**:
A set of shapes that merge with each other and share one material.
_Avoid_: Container, fusion group, cluster

**Member**:
One real HTML control that belongs to a glass group.
_Avoid_: Item, element, child

**Surface**:
The single painted area behind all the members of a glass group.
_Avoid_: Layer, panel, lens, loupe

**Loupe**:
A clear glass of its own, over one control, that exists only while the host holds it and lifts, stretches and splits colour as it moves.
_Avoid_: Lens, dragged glass, magnifier, bubble

**Foreground**:
Decoration a host draws inside a held loupe, above its glass, with a bend of its own and items that grow in place with the lift, such as a tab bar's labels in the selected colour.
_Avoid_: Overlay, content layer, tint

**Colour split**:
The backdrop's colours parted along a held loupe's rim, a little while it is held still and more while it moves.
_Avoid_: Chromatic aberration, dispersion, fringe

**Backdrop**:
Whatever is visually behind a surface.
_Avoid_: Background, source

**Marked content**:
Page content the host has declared as bendable by glass.
_Avoid_: Backdrop wrapper, registered backdrop, source

**Delivery path**:
The way refraction reaches the backdrop on a given browser engine: backdrop filter, copy, frost, or solid (a surface in system colours, for forced colours).
_Avoid_: Renderer, backend, mode

**Variant**:
The kind of material a glass group shows: regular, clear, or identity (no glass, with the members laid out as before).
_Avoid_: Style, type, mode

**Tint**:
The one colour a glass group's material takes, which follows how bright the backdrop is.
_Avoid_: Accent, fill, colour overlay

**Scheme**:
Whether a glass group uses its light or its dark material.
_Avoid_: Theme, appearance, mode

**Map**:
An image that describes one optical property of a glass group at every pixel: displacement, highlight or coverage.
_Avoid_: Texture, mask

**Step**:
One in-between shape of a glass group during motion.
_Avoid_: Frame or keyframe (for this shape; both keep their browser meanings), snap

**Pilot**:
The bar of three capsules, built from the library's own primitives, that the motion checks run on.
_Avoid_: Demo
