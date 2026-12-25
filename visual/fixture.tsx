import { StrictMode, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { GlassBackdrop, GlassGroup, Glass, GlassLoupe } from "liquid-glazz";
import "liquid-glazz/style.css";
import "./fixture.css";
import { FaultFixture, injectFault } from "./faults";
import { Hazards } from "./hazards";
import { RampsFixture } from "./ramps";

const query = new URLSearchParams(location.search);
const scheme = query.get("scheme");
const path = query.get("path") as "copy" | "backdrop-filter" | "frost" | null;
const deliveryPath = path ?? "auto";
const value = query.get("resolution");
const resolution = value === null || value === "auto" ? "auto" : Number(value);
// The variant shown when the group is not identity.
const variant = query.get("variant") === "clear" ? "clear" : "regular";
const tint = query.get("tint") ?? undefined;
const schemeProp = scheme === "light" || scheme === "dark" ? scheme : undefined;
// `?probe` is the refraction stripe, the default the grid.
const backdrop = query.has("probe") ? "probe" : "grid";

// Copy-path extras: phrases for Find on Page, and backdrops the limits apply to.
function Phrases() {
  return query.has("find") ? <>
    <p className="phrase">quokkaflow</p>
    <p className="phrase abs">quokkaabs</p>
    <img className="phrase absimg" alt="" width={40} height={24}
      src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='24'%3E%3Crect width='40' height='24' fill='%23f0f'/%3E%3C/svg%3E" />
    <input className="phrase field" id="field" name="field" aria-label="Field" />
  </> : null;
}

function Extras() {
  const [far, setFar] = useState(true);
  return <>
    {query.has("two") && <>
      <GlassBackdrop asChild><aside className="column">quokkacolumn</aside></GlassBackdrop>
      {far && <GlassBackdrop asChild><article className="far">quokkafar</article></GlassBackdrop>}
      <button type="button" className="unmount" onClick={() => setFar(false)}>Remove far backdrop</button>
    </>}
  </>;
}
function MergedFixture() {
  const [third, setThird] = useState(query.get("merged") === "3");
  const [spacing, setSpacing] = useState(8);
  return <>
    <GlassBackdrop asChild><main className={backdrop}><Phrases /></main></GlassBackdrop>
    <Extras />
    <GlassGroup asChild spacing={spacing} variant={query.has("identity") ? "identity" : variant} deliveryPath={deliveryPath} resolution={resolution}>
      <section className="merged" aria-label="Glass group">
        <Glass asChild><button type="button" className="capsule" aria-label="Toggle third member"
          onClick={() => setThird(value => !value)} /></Glass>
        <Glass asChild><button type="button" className="capsule" aria-label="Toggle spacing"
          onClick={() => setSpacing(value => value === 8 ? 0 : 8)} /></Glass>
        {third && <Glass asChild><button type="button" className="capsule" aria-label="Remove third member"
          onClick={() => setThird(false)} /></Glass>}
      </section>
    </GlassGroup>
  </>;
}

// The pilot, the bar the motion checks run on: the page merges and splits the members
// with a CSS transition, whatever the reduced-motion setting of the run.
function PilotFixture() {
  const [expanded, setExpanded] = useState<number | null>(null);
  return <>
    <GlassBackdrop asChild><main className={backdrop} /></GlassBackdrop>
    <GlassGroup asChild variant={variant} deliveryPath={deliveryPath} resolution={resolution}>
      <nav className="pilot" aria-label="Glass group" style={{ "--dur": `${Number(query.get("dur")) || 350}ms` } as CSSProperties}>
        {["One", "Two", "Three"].map((label, i) =>
          <Glass asChild key={label}>
            <button type="button" className="capsule" aria-pressed={expanded === i}
              onClick={() => setExpanded(old => old === i ? null : i)}>{label}</button>
          </Glass>)}
      </nav>
    </GlassGroup>
  </>;
}

function LoupeFixture() {
  const [held, setHeld] = useState(!query.has("rest"));
  const probe = query.has("splitprobe");
  return <>
    <GlassBackdrop asChild><main style={{ background: probe
      ? "linear-gradient(90deg, white 219px, black 219px 221px, white 221px)" : "#111" }} /></GlassBackdrop>
    <GlassGroup className="loupe-bar" style={probe ? { top: 340 } : undefined} variant={probe ? "clear" : "regular"} scheme="light" deliveryPath={query.has("nativebar") ? "auto" : deliveryPath} resolution={resolution}>
      <Glass className="loupe-tabs">
        <span className="east-tab"><b>QuokkaEast</b></span><span>QuokkaWest</span>
      </Glass>
    </GlassGroup>
    {query.has("groups") && <>
      <GlassGroup className="loupe-bar" style={{ top: 246 }} deliveryPath={deliveryPath} resolution={resolution}>
        <Glass className="loupe-tabs">QuokkaSouth</Glass>
      </GlassGroup>
      <GlassLoupe className="loupe-track" held deliveryPath={deliveryPath} resolution={resolution}><div className="loupe-knob" /></GlassLoupe>
    </>}
    {!query.has("withoutLoupe") && <GlassLoupe asChild held={held} split={!query.has("nosplit")} deliveryPath={deliveryPath} resolution={resolution}>
      <div className="loupe-track" id="drag-track"><button className="loupe-knob" onClick={() => setHeld(!held)} /></div>
    </GlassLoupe>}
  </>;
}

function Fixture() {
  const [identity, setIdentity] = useState(query.has("identity"));
  // `?switch`: a button that swaps regular and clear on the mounted group.
  const [shown, setShown] = useState<"regular" | "clear">(variant);
  const member = useRef<HTMLElement>(null);
  const group = (
    <GlassGroup asChild variant={identity ? "identity" : shown} deliveryPath={deliveryPath} resolution={resolution}
      scheme={schemeProp} tint={tint}>
      <section aria-label="Glass group">
        <Glass asChild ref={member} className="member" onClick={() => setIdentity(old => !old)}>
          <button type="button" aria-label="Toggle glass" className="capsule"
            onClick={e => { e.currentTarget.dataset.refMatches = String(e.currentTarget === member.current); }}>
            {query.has("text") && "Toggle glass"}
          </button>
        </Glass>
      </section>
    </GlassGroup>
  );
  const nested = query.get("hazards") === "self";
  return <>
    <GlassBackdrop asChild><main className={backdrop}>
      <Phrases />
      {query.has("hazards") && <Hazards />}
      {nested && group}
    </main></GlassBackdrop>
    <Extras />
    {!nested && group}
    {query.has("switch") && <button type="button" className="unmount" onClick={() => setShown(old => old === "clear" ? "regular" : "clear")}>Switch variant</button>}
  </>;
}

// `?compare`: each variant in its own group over the same backdrop, one labelled
// row each, to judge them side by side. `?compare=identity,regular,clear` picks the rows.
const variants = ["identity", "regular", "clear"] as const;
function CompareFixture() {
  const asked = (query.get("compare") || "regular,clear").split(",");
  const rows = variants.filter(v => asked.includes(v));
  return <>
    <GlassBackdrop asChild><main className={backdrop} /></GlassBackdrop>
    {rows.map((v, i) => <div key={v}>
      <span className="compare-label" style={{ top: 72 + i * 128 }}>{v === "identity" ? "no glass" : v}</span>
      <GlassGroup asChild variant={v} deliveryPath={deliveryPath} resolution={resolution} scheme={schemeProp}>
        <section aria-label={`${v} glass`} style={{ top: 88 + i * 128 }}>
          <Glass asChild><button type="button" className="capsule" aria-label={v}>{query.has("text") && v}</button></Glass>
        </section>
      </GlassGroup>
    </div>)}
  </>;
}

// safaridriver has no reduced-motion override. Substitute a matching or
// nonmatching native MediaQueryList for this preference in its probe alone.
if (query.has("splitprobe") && query.has("testmotion")) {
  const nativeMatch = window.matchMedia.bind(window);
  window.matchMedia = media => nativeMatch(media === "(prefers-reduced-motion: reduce)"
    ? query.get("testmotion") === "reduce" ? "all" : "not all" : media);
}

const fault = query.get("fault");
if (fault) injectFault(fault);
// `?loupe&fault=<kind>` arms the fault over the loupe fixture instead.
createRoot(document.getElementById("fixture")!).render(<StrictMode>{fault && !query.has("loupe")
  ? <FaultFixture deliveryPath={deliveryPath} resolution={resolution} />
  : query.has("ramps") ? <RampsFixture deliveryPath={deliveryPath} resolution={resolution} />
  : query.has("loupe") ? <LoupeFixture /> : query.has("compare") ? <CompareFixture /> : query.has("pilot") ? <PilotFixture /> : query.has("merged") ? <MergedFixture /> : <Fixture />}</StrictMode>);
