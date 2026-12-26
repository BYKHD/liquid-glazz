import { Children, cloneElement, isValidElement, createContext, forwardRef, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefCallback } from "react";
import { exitMs, leaveLoupe, loupeState, showsSplit, type LoupeState } from "./loupe-state";
import type { LoupeDrawing } from "./loupe-lift";
import { experiments } from "./steps";
import { registerGroup, registerLoupe, copyGroups } from "./loupe-copy";
import { registerBackdrop, startCopies } from "./copy";
import { useEnvironment, useGroupSurface, warnBackdropRoot, type DeliveryPath } from "./delivery";
import { GlassFilter, maskUrl, surfaceFilter, regularShadow, type Scheme } from "./filter";
import { Host, inertProps, type HostProps } from "./host";
import type { LoupeProfile } from "./geometry";
import type { Resolution } from "./resolution";

export interface GlassGroupProps extends HostProps {
  spacing?: number;
  variant?: "regular" | "clear" | "identity";
  deliveryPath?: DeliveryPath;
  resolution?: Resolution;
  scheme?: Scheme;
  /** Colours the glass, for a main action or a selected state. Any CSS colour, `var()` included.
   * One tint per group: it follows how bright the page beneath is, as Apple's does. Its alpha
   * mixes it with the untinted glass. */
  tint?: string;
}

// React 18 warns about a layout effect in a server render, though none run there.
const useClientLayoutEffect = typeof document === "undefined" ? useEffect : useLayoutEffect;

const MemberContext = createContext<RefCallback<HTMLElement> | null>(null);

export const Glass = forwardRef<HTMLElement, HostProps>(function Glass(props, ref) {
  const register = useContext(MemberContext);
  if (!register) throw new Error("Glass must be inside a GlassGroup");
  return <Host props={props} forwarded={ref} register={register} attributes={{ "data-glass-member": "" }} />;
});

// Marks the content the copy path copies. It registers on commit, never on the server.
export const GlassBackdrop = forwardRef<HTMLElement, HostProps>(function GlassBackdrop(props, ref) {
  return <Host props={props} forwarded={ref} register={registerBackdrop} attributes={{ "data-glass-backdrop": "" }} />;
});

const noMembers: HTMLElement[] = [];

export interface GlassLoupeProps extends HostProps {
  held?: boolean;
  /** An inward bevel for a slider's knob (default), or a fold for a tab bar's lens or a
   * switch's thumb, which shows the bar or track beneath it smaller.
   * Each is one curve around the whole rim. */
  bend?: LoupeProfile;
  /** Whether the held rim splits colour (default true), as Apple's tab-bar lens does. Its
   * switch thumb and slider knob do not. `false` also keeps the foreground unsplit and sharp. */
  split?: boolean;
  /** How much a hold grows the member, as [width, height] multiples of its layout size.
   * Defaults to Apple's held tab-bar lens, [1.214, 1.352]. Apple's switch thumb grows
   * [1.57, 1.6] and its slider knob [1.53, 1.55]. Values that are not finite and positive fall back to the default. */
  heldScale?: readonly [width: number, height: number];
  /** Decoration drawn inside the loupe above its glass, with a bend of its own.
   * It is laid out in the member's box at the page's scale, so it lines up with what lies
   * beneath. Grow each item about its own centre with `scale: var(--glass-loupe-magnify)`
   * (1 at rest, the held width scale when held). It is hidden from assistive technology and inert. Hide what
   * it replaces beneath the loupe yourself. */
  foreground?: ReactNode;
  /** How far the foreground's rim reads inward, in held heights (default 0.2). 0 leaves it unbent. */
  foregroundBend?: number;
  /** The foreground's blur at its outline in points while held (default 1.5), fading out over
   * the bent band; 0 keeps it sharp. Off with the colour split, as under Reduce Motion. */
  foregroundBlur?: number;
  deliveryPath?: DeliveryPath;
  resolution?: Resolution;
}

type LoupeProps = { loupe?: LoupeState | "rest"; bend?: LoupeProfile; colourSplit?: boolean; foreground?: ReactNode; foregroundBend?: number; foregroundBlur?: number;
  heldScale?: readonly [number, number] };

// asChild slots the group onto the track. The track's child is still the member.
export const GlassLoupe = forwardRef<HTMLElement, GlassLoupeProps>(function GlassLoupe(
  { held = false, bend = "bevel", split = true, heldScale, foreground, foregroundBend = 0.2, foregroundBlur = 1.5, asChild, children, ...props }, ref,
) {
  const parent = useContext(MemberContext);
  const [state, setState] = useState<LoupeState>(held ? "held" : undefined);
  const next = loupeState(held, state);
  if (state !== next) setState(next);
  useEffect(() => {
    if (next !== "leaving") return;
    return leaveLoupe(() => setState(undefined));
  }, [next]);
  if (parent) throw new Error("GlassLoupe must be outside a GlassGroup");
  const track = asChild ? Children.only(children) as ReactElement<HostProps> : null;
  const child = track ? track.props.children : children;
  if (!isValidElement(child) || typeof child.type === "symbol")
    throw new Error("GlassLoupe requires a single child element as its member");
  const member = <Glass asChild data-glass-loupe={next}>{child}</Glass>;
  return <Group {...props} asChild={asChild} ref={ref} loupe={next ?? "rest"} bend={bend} colourSplit={split} heldScale={heldScale} variant="clear"
    foreground={foreground} foregroundBend={foreground == null ? undefined : foregroundBend} foregroundBlur={foregroundBlur}>
    {track ? cloneElement(track, undefined, member) : member}
  </Group>;
});

export const GlassGroup = forwardRef<HTMLElement, GlassGroupProps>(function GlassGroup(props, ref) {
  return <Group {...props} ref={ref} />;
});

const Group = forwardRef<HTMLElement, GlassGroupProps & LoupeProps>(function Group(
  { loupe, bend, colourSplit, heldScale, foreground, foregroundBend, foregroundBlur, spacing = 8, variant = "regular", scheme, tint, deliveryPath = "auto", resolution = "auto", ...props }, ref,
) {
  const [group, setGroup] = useState<HTMLElement | null>(null);
  const [members, setMembers] = useState<HTMLElement[]>(noMembers);
  const register = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    setMembers(old => [...old, node]);
    return () => setMembers(old => old.filter(member => member !== node));
  }, []);
  useEffect(() => {
    if (group && !loupe) return registerGroup(group, members);
  }, [group, members, loupe]);
  const identity = variant === "identity";
  const clear = variant === "clear";
  const [surfaceNode, setSurfaceNode] = useState<HTMLDivElement | null>(null);
  const environment = useEnvironment(group, deliveryPath, scheme, surfaceNode, tint);
  const copyLoupe = !!loupe && environment.refract === "copy";
  useClientLayoutEffect(() => {
    if (copyLoupe && members[0]) return registerLoupe(members[0]);
  }, [copyLoupe, members]);
  const reported = useRef(false);
  const report = useCallback((message: string, error: unknown) => {
    if (reported.current) return;
    reported.current = true;
    console.error(message, error);
  }, []);
  const [failedCopies] = useState(() => new WeakSet<HTMLElement>());
  const [drawing] = useState<LoupeDrawing | undefined>(() => loupe ? { width: 0, height: 0, progress: 0, distance: 0, trimX: 0, trimY: 0 } : undefined);
  const split = !!colourSplit && !!environment.refract && showsSplit(loupe, environment.reducedMotion) && !experiments.disableSplit;
  const { box, ready, rim, overlay, failed } = useGroupSurface(group, members,
    Number.isFinite(spacing) ? Math.max(0, spacing) : 8, environment.refract,
    environment.refract === "copy" ? resolution : "auto", identity, report, clear, loupe ? surfaceNode : undefined, drawing, bend, foregroundBend,
    heldScale?.every(n => Number.isFinite(n) && n > 0) ? heldScale : undefined,
    environment.scheme === "light" ? environment.tint : undefined);
  const id = `glass-${useId()}-${ready?.revision ?? 0}`;
  const path = identity ? undefined : environment.solid ? "solid" : ready?.path ?? "frost";
  const copy = path === "copy";
  useEffect(() => {
    if (group && path === "backdrop-filter") warnBackdropRoot(group);
  }, [group, path]);
  const [lens, setLens] = useState<HTMLElement | null>(null);
  const isLoupe = !!loupe;
  const copies = useRef<ReturnType<typeof startCopies>>(null);
  useEffect(() => {
    if (!copy || !lens) return;
    const started = copies.current = startCopies(lens, failedCopies, report);
    const stopGroups = isLoupe ? copyGroups(lens, started.place, report) : undefined;
    return () => {
      stopGroups?.();
      started.stop();
      copies.current = null;
    };
  }, [copy, lens, failedCopies, report, isLoupe]);
  // The surface may have moved without resizing: place the copies again.
  useEffect(() => copies.current?.schedule());
  const maps = ready?.maps ?? rim?.maps;
  const splitting = split && !!ready?.clear;
  const blur = Number.isFinite(foregroundBlur) ? Math.max(0, foregroundBlur!) : 0;
  // The images laid over the filter, at full density once at rest.
  const images = maps && (overlay ?? maps);
  const share = ready?.share ?? 1;
  const shape = box?.shape;
  const multiple = !!shape && shape.members.length > 1;
  const shadow = ready && !ready.clear ? regularShadow(ready.maps.size, environment.scheme) : undefined;
  // A loupe's box can be trimmed near a screen edge (trimLoupe in delivery.ts); what lies in it is not.
  const trim = (axis: "x" | "y") => isLoupe ? `var(--glass-loupe-trim-${axis}, 0px)` : "0px";
  const fullBox = (axis: "x" | "y") => `(100% + 2 * ${trim(axis)})`;
  const outset = (percent: number, axis: "x" | "y") => `calc(-1 * ${trim(axis)} - ${fullBox(axis)} * ${percent / 100})`;
  const surface = identity ? null : (
    <div ref={setSurfaceNode} data-glass-surface="" data-glass-loupe-surface={loupe}
      data-glass-loupe-copy={isLoupe && environment.refract === "copy" && !failed ? "" : undefined} data-glass-multiple={multiple ? "" : undefined} data-glass-mapped={maps ? "" : undefined} aria-hidden="true" {...inertProps} style={{
      color: tint,
      transitionDuration: loupe === "leaving" ? exitMs + "ms" : undefined,
      left: isLoupe ? undefined : box?.left, top: isLoupe ? undefined : box?.top, width: isLoupe && shape ? `calc(${shape.width}px - 2 * var(--glass-loupe-trim-x, 0px))` : shape?.width,
      height: isLoupe && shape ? `calc(${shape.height}px - 2 * var(--glass-loupe-trim-y, 0px))` : shape?.height,
      borderRadius: multiple ? undefined : shape?.members[0].r,
      backdropFilter: ready && !copy ? surfaceFilter(id, splitting) : undefined,
      boxShadow: multiple ? undefined : shadow,
      filter: multiple && shadow ? `drop-shadow(${shadow})` : undefined,
    }}>
      {multiple && shape.members.map((m, i) =>
        <span data-glass-frost-member="" key={i} style={{ left: m.x, top: m.y, width: m.w, height: m.h, borderRadius: m.r }} />
      )}
      {images && <div data-glass-underlay="" style={{ WebkitMaskImage: `url(${maskUrl(images.coverage)})`, maskImage: `url(${maskUrl(images.coverage)})` }} />}
      {copy && <div data-glass-layer="" data-glass-reduced={share < 1 ? "" : undefined}
        style={{ "--glass-share": share } as CSSProperties}>
        <div data-glass-lens="" ref={setLens} style={{ filter: surfaceFilter(id, splitting) }} />
      </div>}
      {isLoupe && foreground != null && <div data-glass-foreground=""
        style={{ filter: ready?.maps.foreground ? `url("#${id}-foreground")` : undefined }}>
        <div data-glass-foreground-content="">{foreground}</div>
      </div>}
      {images && <img data-glass-highlight={(ready?.clear ?? clear) ? "clear" : environment.scheme} src={images.highlight} alt="" />}
      {images && <img data-glass-side="" src={environment.scheme === "light" ? images.lightSide ?? images.side : images.side} alt="" aria-hidden="true" {...inertProps}
        style={{ left: outset(images.sidePadX, "x"), width: `calc(${fullBox("x")} * ${1 + images.sidePadX / 50})`,
          top: outset(images.sidePadY, "y"), height: `calc(${fullBox("y")} * ${1 + images.sidePadY / 50})` }} />}
      {ready && <svg width="0" height="0" aria-hidden="true" {...inertProps} focusable="false">
        <defs><GlassFilter key={id} id={id} maps={ready.maps} scheme={environment.scheme} copy={copy} share={share} clear={ready.clear} split={splitting} drawing={drawing}
          foregroundBlur={blur} tint={environment.tint} /></defs>
      </svg>}
    </div>
  );
  return <MemberContext.Provider value={register}>
    <Host props={tint === undefined ? props : { ...props, style: { "--glass-face": `color-mix(in srgb, ${tint} 80%, transparent)`, ...props.style } as CSSProperties }}
      forwarded={ref} register={setGroup} firstChild={surface}
      attributes={{ "data-glass-group": "", "data-glass-path": path, "data-glass-resolution": copy ? String(share) : undefined,
        "data-glass-unmeasured": !identity && loupe !== "rest" && !box && !(isLoupe && environment.refract === "copy" && !failed) ? "" : undefined }} />
  </MemberContext.Provider>;
});

// Names for tools that read the element type, such as React DevTools and Storybook snippets.
Glass.displayName = "Glass";
GlassBackdrop.displayName = "GlassBackdrop";
GlassLoupe.displayName = "GlassLoupe";
GlassGroup.displayName = "GlassGroup";
