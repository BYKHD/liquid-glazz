import { useState } from "react";
import { Glass, GlassBackdrop, GlassGroup, type GlassGroupProps } from "liquid-glazz";

// Exercise the built package at the browser APIs it already calls. The fixture
// can disarm a fault without notifying the group or changing its geometry.
export function injectFault(kind: string) {
  const state = document.documentElement.dataset;
  state.fault = kind;
  state.errors = "0";
  function fail(kind: string) {
    if (state.fault === kind) throw new Error("Injected glass " + kind + " failure");
  }
  const encode = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...args) {
    fail("map");
    return encode.apply(this, args);
  };
  const decode = HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode = async function () {
    fail("decode");
    return decode.call(this);
  };
  const clone = Node.prototype.cloneNode;
  Node.prototype.cloneNode = function (deep) {
    if (this instanceof Element && this.hasAttribute("data-fault-node")) fail("copy");
    return clone.call(this, deep);
  };
  const error = console.error;
  console.error = (...args) => {
    if (args[1] instanceof Error && args[1].message.startsWith("Injected glass")) {
      state.errors = String(Number(state.errors) + 1);
    }
    error(...args);
  };
}

export function FaultFixture({ deliveryPath, resolution }: GlassGroupProps) {
  const [backdrop, setBackdrop] = useState(0);
  const [group, setGroup] = useState(0);
  const [identity, setIdentity] = useState(false);
  return <div className="fault-page">
    <GlassBackdrop key={`backdrop-${backdrop}`} asChild><main className="grid fault-left"><i data-fault-node="" /></main></GlassBackdrop>
    <GlassBackdrop asChild><aside className="grid fault-right" /></GlassBackdrop>
    <GlassGroup key={`group-${group}`} asChild variant={identity ? "identity" : "regular"} deliveryPath={deliveryPath} resolution={resolution}>
      <section aria-label="Glass group">
        <Glass asChild><button className="capsule" type="button" onClick={() => setIdentity(v => !v)}>Toggle glass</button></Glass>
      </section>
    </GlassGroup>
    <div className="fault-controls">
      <button onClick={() => setBackdrop(v => v + 1)}>Remount backdrop</button>
      <button onClick={() => setGroup(v => v + 1)}>Remount group</button>
    </div>
  </div>;
}
