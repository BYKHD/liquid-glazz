// Property checks of the copy path, run on Playwright's Chromium
// (forced) and WebKit (copy.pw.ts), and on desktop Safari through safaridriver
// over plain WebDriver (safari.pw.ts). One set of checks, two drivers.
import type { Page } from "@playwright/test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

export interface Driver {
  engine: "chromium" | "webkit" | "safari";
  goto(query: string): Promise<void>;
  motion?(reduce: boolean): Promise<void>;
  evaluate<T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T>;
  /** The viewport as a base64 PNG, at whatever pixel ratio the engine draws. */
  screenshot(): Promise<string>;
}

const base = process.env.FIXTURES ?? "http://127.0.0.1:4187/";

export function playwright(page: Page, engine: "chromium" | "webkit"): Driver {
  return {
    engine,
    motion: reduce => page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" }),
    // Default to full resolution on the pinned engines: Playwright's WebKit draws
    // no glass for a copy filtered at a reduced one.
    goto: async query => {
      const url = new URL(query, base);
      if (!url.searchParams.has("resolution")) url.searchParams.set("resolution", "1");
      await page.goto(url.href);
    },
    evaluate: (fn, arg) => page.evaluate(fn as never, arg) as never,
    screenshot: async () => (await page.screenshot({ scale: "css" })).toString("base64"),
  };
}

export async function safari(port: number): Promise<Driver & { close(): Promise<void> }> {
  const server = spawn("safaridriver", ["-p", String(port)], { stdio: "ignore" });
  // A timed-out test never reaches close(); an orphaned safaridriver keeps
  // Safari paired and fails every later session in the run.
  const stop = () => server.kill();
  process.once("exit", stop);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(`WebDriver ${path}: ${value?.message ?? response.status}`);
    return value;
  };
  let session = "";
  for (let attempt = 0; !session; attempt++) {
    try {
      session = (await call("POST", "/session", { capabilities: { alwaysMatch: { browserName: "safari" } } })).sessionId;
    } catch (error) {
      if (attempt > 20) {
        server.kill();
        throw new Error(`Desktop Safari is not available through safaridriver. Turn on Remote Automation once (Safari's Develop menu, or safaridriver --enable). ${error}`);
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  const at = `/session/${session}`;
  await call("POST", `${at}/window/rect`, { width: 402, height: 874 + 100 });
  return {
    engine: "safari",
    goto: async query => { await call("POST", `${at}/url`, { url: base + query }); },
    evaluate: async (fn, arg) => {
      const script = `const [arg, done] = arguments; Promise.resolve((${fn})(arg)).then(value => done({ value }), error => done({ error: [error, error && error.stack].join("\\n") }));`;
      const result = await call("POST", `${at}/execute/async`, { script, args: [arg ?? null] });
      if (result.error) throw new Error(result.error);
      return result.value;
    },
    screenshot: () => call("GET", `${at}/screenshot`),
    close: async () => {
      await call("DELETE", at).catch(() => {});
      server.kill();
      process.off("exit", stop);
    },
  };
}

// ---- Helpers ----------------------------------------------------------------

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean, what: string, timeout = 5000) {
  const end = Date.now() + timeout;
  let value = await read();
  while (!ok(value)) {
    if (Date.now() > end) assert.fail(`${what}: last ${JSON.stringify(value)}`);
    await new Promise(resolve => setTimeout(resolve, 50));
    value = await read();
  }
  return value;
}

const path = (d: Driver) => d.evaluate(() => document.querySelector("[data-glass-group]")?.getAttribute("data-glass-path"));
const frames = (d: Driver) => d.evaluate(() => new Promise<void>(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const onCopy = async (d: Driver) => {
  await until(() => path(d), value => value === "copy", "data-glass-path");
  await frames(d);
};

/** RGB at CSS points of the composited viewport. */
async function rgb(d: Driver, points: Array<[number, number]>) {
  // Safari's WebDriver screenshot returns the last presented frame, which can
  // predate the DOM (a blank page just after load); let two frames go by.
  await frames(d);
  const png = await d.screenshot();
  return d.evaluate(async ({ png, points }) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const ratio = image.width / innerWidth;
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return points.map(([x, y]) => {
      const [r, g, b] = context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data;
      return [r, g, b];
    });
  }, { png, points });
}

/** Green-channel scan down the straight top rim on the 3× iPhone fixture. */
export async function checkHeldFold(d: Driver) {
  const path = d.engine === "chromium" ? "backdrop-filter" : "copy";
  const points: Array<[number, number]> = Array.from({ length: 30 }, (_, depth) => [70, (2357 + depth) / 3]);
  const scan = async (backdrop: string) => {
    await d.goto(`?ramps=${backdrop}&loupe&path=${path}&resolution=1`);
    await until(() => d.evaluate(() => ({
      paths: [...document.querySelectorAll<HTMLElement>("[data-glass-group]")].map(g => g.dataset.glassPath),
      held: document.querySelector<HTMLElement>("[data-glass-loupe]")?.style.scale,
      carried: !!document.querySelector("[data-glass-loupe-ready] [data-glass-group-copy]"),
    })), s => s.paths.length === 2 && s.paths.every(p => p === path) && s.held === "1.214 1.352"
      && (path !== "copy" || s.carried), "held fold over the lifted bar");
    return (await rgb(d, points)).map(pixel => pixel[1]);
  };
  await d.motion?.(false);
  const dark = await scan("g64"), light = await scan("g192");
  // The page passes the change of grey through. Past the bar edge its gain falls to ~0.47.
  const edge = light.findIndex((v, i) => i >= 15 && (v - dark[i]) / 128 < 0.7) / 3;
  assert.ok(Math.abs(edge - 7.4) <= 0.5, `bar edge at ${edge} pt`);
  const ink = async (backdrop: string) => (await scan(backdrop)).map((v, i) => light[i] - v);
  const line = await ink("l2364"), deeper = await ink("l2367");
  // iOS 27.0's curve: a source row 7 px in shows once about 2 px from the outline
  // and again about 19 px in, with 12 rows of page nearer the edge between.
  const outer = (values: number[]) => values.findIndex(ink => ink > 30), inner = (values: number[]) => values.reduce((last, ink, i) => ink > 30 ? i : last, -1);
  assert.ok(outer(line) >= 0 && outer(line) <= 4 && Math.abs(inner(line) - 19) <= 2, `7 px line appears on both fold branches: ${line}`);
  assert.ok(Math.max(...line.slice(5, 17)) < 4, "unmarked page between the two copies");
  // The steep branches can step over a one-pixel row on WebKit's own sampling.
  if (d.engine === "chromium") assert.ok(outer(deeper) >= 0 && outer(deeper) < outer(line) && inner(deeper) > inner(line), "deeper source moves outward on the mirrored branch");
}

async function red(d: Driver, points: Array<[number, number]>) {
  return (await rgb(d, points)).map(pixel => pixel[0]);
}

const member = (d: Driver) => d.evaluate(() => {
  const r = document.querySelector("[data-glass-member]")!.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
});

// Safari can keep the old filter raster after an in-place primitive edit.
// Attach a fresh filter so the control differs only in displacement.
async function zeroDisplacement(d: Driver) {
  await d.evaluate(() => {
    const filter = document.querySelector("filter")!;
    const control = filter.cloneNode(true) as SVGFilterElement;
    control.id = "zero-displacement";
    control.querySelector("feDisplacementMap")!.setAttribute("scale", "0");
    filter.after(control);
    document.querySelector<HTMLElement>("[data-glass-lens]")!.style.filter = `url("#${control.id}")`;
  });
  await frames(d);
}

/** Exercise a rest resize across the auto threshold on the display Safari actually uses. */
export async function checkReducedCopy(d: Driver, expected: number) {
  await d.goto("?probe&path=copy&scheme=light&resolution=auto");
  await onCopy(d);
  const before = await d.evaluate(() => document.querySelector("filter")!.id);
  const { ratio, stripeTop, stripeHeight } = await d.evaluate(expected => {
    const button = document.querySelector<HTMLElement>("[data-glass-member]")!;
    // At full density, 160k fits at 2/3; 300k needs 1/2.
    const pixels = expected === 0.5 ? 300_000 : 160_000;
    const height = Math.ceil(pixels / (button.offsetWidth * devicePixelRatio ** 2));
    button.style.height = height + "px";
    // A wider stripe survives the regular material's interior blur on tall bars.
    const stripeHeight = Math.min(48, height / 3);
    const stripeTop = button.getBoundingClientRect().top + stripeHeight / 2;
    document.querySelector("main")!.style.background =
      `linear-gradient(#111 ${stripeTop}px, white ${stripeTop}px ${stripeTop + stripeHeight}px, #111 ${stripeTop + stripeHeight}px)`;
    return { ratio: devicePixelRatio, stripeTop, stripeHeight };
  }, expected);
  await until(() => d.evaluate(() => document.querySelector("filter")!.id), id => id !== before, "resized rest maps");
  const actual = await d.evaluate(async () => {
    const surface = document.querySelector("[data-glass-surface]")!.getBoundingClientRect();
    const map = new Image();
    map.src = document.querySelector("feImage")!.getAttribute("href")!;
    await map.decode();
    return {
      share: Number(document.querySelector<HTMLElement>("[data-glass-group]")!.dataset.glassResolution),
      width: surface.width, height: surface.height, map: [map.naturalWidth, map.naturalHeight],
    };
  });
  console.info("Safari auto resolution", { ratio, ...actual });
  assert.equal(actual.share, expected);
  assert.deepEqual(actual.map, [actual.width, actual.height].map(length => Math.ceil(length * (ratio * expected))));

  const m = await member(d);
  // The amount of bend depends on the member height. Sample the bevel band
  // across the white probe rather than assuming it lands on one specific row.
  const rim: Array<[number, number]> = Array.from({ length: 12 }, (_, i) => [m.x, m.top + i + 1]);
  const filterId = await d.evaluate(() => document.querySelector("filter")!.id);
  await zeroDisplacement(d);
  const unbent = await red(d, rim);
  await d.evaluate(id => { document.querySelector<HTMLElement>("[data-glass-lens]")!.style.filter = `url("#${id}")`; }, filterId);
  await until(() => red(d, rim), bent => bent.some((value, i) => value > unbent[i] + 30), `stripe did not bend (control ${unbent})`);
  await d.evaluate(() => { document.querySelector<HTMLElement>("[data-glass-lens]")!.style.filter = 'url("#zero-displacement")'; });
  await d.evaluate(() => scrollTo(0, 12));
  await frames(d);
  // This row was dark before the scroll and now lies inside the stripe.
  const [stripe, below] = await red(d, [[m.x, stripeTop - 6], [m.x, stripeTop + stripeHeight]]);
  assert.ok(stripe > below + 25, `stripe out of place after scrolling: ${stripe} vs ${below}`);
}

async function checkFaceStripe(d: Driver, share: number) {
  await d.goto(`?identity&path=copy&scheme=light&resolution=${share}`);
  await until(() => d.evaluate(() => !!document.querySelector("[data-glass-member]")), Boolean, "member");
  const m = await member(d);
  await d.evaluate(y => {
    const main = document.querySelector("main")!;
    // A unitless line height follows each descendant's font size. Resolving
    // it at the parent's 16px font would put the stripe 36px too high.
    main.parentElement!.style.font = "16px/1.5 sans-serif";
    const heading = document.createElement("div");
    heading.style.fontSize = "40px";
    heading.textContent = "Heading";
    const stripe = document.createElement("div");
    stripe.className = "face-stripe";
    stripe.style.cssText = "height: 8px; background: white";
    main.style.background = "#111";
    main.style.paddingTop = (y - 60 - 4) + "px";
    main.append(heading, stripe);
    document.querySelector<HTMLElement>("[data-glass-member]")!.click();
  }, m.y);
  await onCopy(d);
  assert.equal(await d.evaluate(() => Number(document.querySelector<HTMLElement>("[data-glass-group]")!.dataset.glassResolution)), share);
  const centre: Array<[number, number]> = [[m.x, m.y]];
  // Show, then hide, only the stripe in the copy. The page and its frost
  // underlay still show the original, so neither can supply the difference at
  // this pixel. Read as a pair until the copy is drawn: its filter decodes
  // after data-glass-path reports the copy.
  const stripe = (shown: boolean) => d.evaluate(shown => {
    document.querySelector<HTMLElement>("[data-glass-copy] .face-stripe")!.style.visibility = shown ? "" : "hidden";
  }, shown);
  await until(async () => {
    await stripe(true);
    const [visible] = await red(d, centre);
    await stripe(false);
    const [hidden] = await red(d, centre);
    return { visible, hidden };
  }, ({ visible, hidden }) => visible > hidden + 30, "stripe at the face centre");
}

/** How many times WebKit's find, which skips text under an empty content box, matches a word. */
const finds = (d: Driver, word: string) => d.evaluate(word => {
  getSelection()!.removeAllRanges();
  let count = 0;
  while ((window as unknown as { find(word: string, ...flags: boolean[]): boolean }).find(word, false, false, false) && count < 9) count++;
  getSelection()!.removeAllRanges();
  return count;
}, word);

// ---- Checks -----------------------------------------------------------------

export const checks: Record<string, (d: Driver) => Promise<void>> = {
  async "the engine check picks the delivery path"(d) {
    await d.goto("");
    await until(() => path(d), value => value === (d.engine === "chromium" ? "backdrop-filter" : "copy"), "auto path");
  },

  async "the copy is one inert, hidden clone without ids or input names, and carries typed state"(d) {
    await d.goto("?find&path=copy");
    await onCopy(d);
    const state = await d.evaluate(() => {
      const copies = document.querySelectorAll<HTMLElement>("[data-glass-copy]");
      const field = document.querySelector<HTMLInputElement>("main .field")!;
      field.value = "typed";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      const clone = copies[0].querySelector<HTMLInputElement>(".field")!;
      clone.focus();
      return {
        copies: copies.length, hidden: copies[0].getAttribute("aria-hidden"), inert: copies[0].inert,
        named: copies[0].querySelectorAll("[id], [name]").length, value: clone.value,
        focused: document.activeElement === clone,
      };
    });
    assert.deepEqual(state, { copies: 1, hidden: "true", inert: true, named: 0, value: "typed", focused: false });
  },

  async "the copy bends a live stripe, stays aligned after a scroll and leaves outside pixels alone"(d) {
    // Light, as the Playwright projects: desktop Safari follows the Mac's appearance.
    await d.goto("?probe&identity&path=copy&scheme=light");
    await until(() => d.evaluate(() => !!document.querySelector("[data-glass-member]")), Boolean, "member");
    const m = await member(d);
    // At the rim the bare page is black; the bevel reads from the white stripe at 323–332.
    const rim: [number, number] = [m.x, m.top + 1];
    // Two pixels out: iOS 27 burns a half-point line just outside the edge.
    const outside: Array<[number, number]> = [[m.x, m.top - 2], [m.x, m.bottom + 2], [m.left - 24, m.y], [m.left + 4, m.top + 2]];
    const plain = await until(() => red(d, [rim, ...outside]), ([value]) => value < 40, "bare page at the rim");
    await d.evaluate(() => document.querySelector<HTMLElement>("[data-glass-member]")!.click());
    await onCopy(d);
    const bent = await until(() => red(d, [rim, ...outside]), ([value]) => value > plain[0] + 100, "glass visible at the rim");
    assert.deepEqual(bent.slice(1), plain.slice(1), "pixels outside the glass changed");

    // No bend: the stripe seen through the glass sits where the page's own does.
    await zeroDisplacement(d);
    const through = async () => {
      const [onStripe, below] = await red(d, [[m.x, 323 + 4], [m.x, 340]]);
      return onStripe - below;
    };
    assert.ok(await until(through, value => value > 30, "stripe at 323–332 through the glass") > 30);
    await d.evaluate(() => scrollTo(0, 16));
    await frames(d);
    const aligned = await d.evaluate(() => {
      const page = document.querySelector("main")!.getBoundingClientRect();
      const copy = document.querySelector("[data-glass-copy] > main")!.getBoundingClientRect();
      return [page.top, page.left, page.width, copy.top - page.top, copy.left - page.left, copy.width - page.width];
    });
    assert.deepEqual(aligned.slice(3), [0, 0, 0], `copy offset from the page after a scroll (page ${aligned.slice(0, 3)})`);
    const [moved, old] = await red(d, [[m.x, 323 - 16 + 4], [m.x, 323 + 4 + 8]]);
    assert.ok(moved - old > 30, `stripe through the glass after a scroll of 16: ${moved} vs ${old}`);

    // Live content: the copy follows a change to the page.
    await d.evaluate(() => { document.querySelector("main")!.style.background = "#111"; });
    await until(through, value => Math.abs(value) < 10, "stripe gone after the page changed");

    if (d.engine !== "webkit") return;
    // Control: without explicit primitive bounds and the composited
    // wrapper, Playwright's WebKit sizes the filter by the viewport-sized clip
    // and the glass leaves its place (once drawn at the viewport's corner; with
    // the output masked by the copy, not drawn at all). Desktop Safari 27.3 did
    // not reproduce it here; the iOS 26.2 Simulator drew flat rectangles instead.
    const corner: [number, number] = [m.x, m.y];
    const [before] = await red(d, [corner]);
    await d.evaluate(() => {
      for (const primitive of document.querySelectorAll("filter > :not(feImage)")) {
        for (const name of ["x", "y", "width", "height"]) primitive.removeAttribute(name);
      }
      document.querySelector<HTMLElement>("[data-glass-layer]")!.style.transform = "none";
    });
    await until(async () => (await red(d, [corner]))[0], value => Math.abs(value - before) > 30,
      "control: without primitive bounds the glass should leave its place");
  },

  async "clear glass bends deeper through a shorter chain and draws the same in light and dark"(d) {
    // The copy path's clear chain, fully clear, over the probe stripe.
    const glass = async (query: string) => {
      await d.goto(`?probe&identity&path=copy&${query}`);
      await until(() => d.evaluate(() => !!document.querySelector("[data-glass-member]")), Boolean, "member");
      await d.evaluate(() => document.querySelector<HTMLElement>("[data-glass-member]")!.click());
      await onCopy(d);
      const m = await member(d);
      // The bevel band reads the white stripe at 323–332 from the black rim;
      // which row it reaches depends on the bend, so sample the band.
      const points: Array<[number, number]> = [...Array.from({ length: 12 }, (_, i) => [m.x, m.top + i + 1] as [number, number]), [m.x, m.y], [m.left + 40, m.y]];
      const pixels = await until(() => red(d, points), values => Math.max(...values.slice(0, 12)) > 140, `glass visible at the rim (${query})`);
      const chain = await d.evaluate(() => {
        const filter = document.querySelector("filter")!;
        return {
          scale: Number(filter.querySelector("feDisplacementMap")!.getAttribute("scale"))
            / Number(document.querySelector<HTMLElement>("[data-glass-group]")!.dataset.glassResolution),
          blurs: filter.querySelectorAll("feGaussianBlur").length,
          frost: filter.querySelectorAll("feBlend, feComponentTransfer").length,
        };
      });
      return { pixels, chain };
    };
    const regular = await glass("scheme=light");
    const light = await glass("variant=clear&scheme=light");
    assert.deepEqual({ ...light.chain, scale: +(light.chain.scale / regular.chain.scale).toFixed(3) }, { scale: 1.3, blurs: 0, frost: 0 });
    const dark = await glass("variant=clear&scheme=dark");
    assert.deepEqual(dark.chain, light.chain);
    const differences = light.pixels.map((value, i) => Math.abs(value - dark.pixels[i]));
    assert.ok(Math.max(...differences) <= 3, `clear glass differs between light and dark: ${light.pixels} vs ${dark.pixels}`);
  },

  async "resolution=auto filters clear glass within its own, larger budget"(d) {
    // The fixture's capsule is about 314 × 64 pt: at 3× regular glass is over its
    // 100k budget at full resolution and takes 2/3, clear stays within 266k.
    const share = async (variant: string) => {
      await d.goto(`?path=copy&resolution=auto&variant=${variant}`);
      await onCopy(d);
      return d.evaluate(() => ({
        share: Number(document.querySelector<HTMLElement>("[data-glass-group]")!.dataset.glassResolution),
        ratio: devicePixelRatio,
      }));
    };
    const regular = await share("regular");
    const clear = await share("clear");
    if (regular.ratio === 3) assert.deepEqual([regular.share, clear.share], [2 / 3, 1]);
    else assert.ok(clear.share >= regular.share, `clear ${clear.share} against regular ${regular.share}`);
  },

  async "scrolling leaves the copy's DOM alone"(d) {
    // Re-inserting a clip restarts its scroll-driven animation; in Safari the
    // copy then froze at the top of the page while the scrolling thread scrolled.
    await d.goto("?merged=3&path=copy");
    await onCopy(d);
    const records = await d.evaluate(async () => {
      const lens = document.querySelector("[data-glass-lens]")!;
      const seen: MutationRecord[] = [];
      const observer = new MutationObserver(list => seen.push(...list));
      observer.observe(lens, { childList: true, subtree: true });
      for (const y of [40, 120, 300, 80]) {
        scrollTo(0, y);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      observer.disconnect();
      return seen.filter(record => record.type === "childList").length;
    });
    assert.equal(records, 0, "the lens's children were re-inserted while scrolling");
  },

  async "where nothing marked lies beneath, the glass shows the frost underlay"(d) {
    // The white body below `main` is not marked. The filter's opaque blurs once
    // turned it into a lifted-black fill that hid the frost.
    // Dark: the old fill was dark grey there, far from the white frost, in every engine.
    await d.goto("?two&path=copy&scheme=dark");
    await onCopy(d);
    const m = await member(d);
    await d.evaluate(top => scrollTo(0, document.querySelector("main")!.getBoundingClientRect().bottom + scrollY - top), m.top + 36);
    await frames(d);
    const [unmarked] = await until(() => red(d, [[m.x, m.top + 50]]), ([value]) => value > 220, "frost below the marked content");
    assert.ok(unmarked > 220);
  },

  async "the clone matches the page after batches of random changes"(d) {
    await d.goto("?find&path=copy");
    await onCopy(d);
    for (let batch = 0; batch < 40; batch++) {
      const [page, copy] = await d.evaluate(async seed => {
        let state = seed + 1;
        const random = (n: number) => (state = (state * 48271) % 2147483647) % n;
        const main = document.querySelector("main")!;
        const nodes = () => [main, ...main.querySelectorAll<HTMLElement>("*")];
        for (let i = 0; i < 6; i++) {
          const all = nodes();
          const at = all[random(all.length)];
          switch (random(5)) {
            case 0: at.append(Object.assign(document.createElement(random(2) ? "span" : "div"), { textContent: `n${state % 97}` })); break;
            case 1: if (at !== main) at.remove(); break;
            case 2: { const other = all[random(all.length)]; if (other !== main && !other.contains(at)) at.prepend(other); break; }
            case 3: at.setAttribute("data-k", String(state % 13)); break;
            default: if (at.firstChild instanceof Text) at.firstChild.data += "x"; else at.className += " c" + (state % 5);
          }
        }
        await new Promise(resolve => requestAnimationFrame(resolve));
        const plain = (root: Element) => {
          const copy = root.cloneNode(true) as Element;
          for (const el of [copy, ...copy.querySelectorAll("*")]) for (const name of ["id", "name", "style", "data-glass-mark"]) el.removeAttribute(name);
          return copy.outerHTML;
        };
        return [plain(main), plain(document.querySelector("[data-glass-copy] > main")!)];
      }, batch);
      assert.equal(copy, page, `batch ${batch}`);
    }
  },

  async "Find on Page skips the copy, including absolutely positioned text added and moved later"(d) {
    await d.goto("?find&path=copy");
    await onCopy(d);
    assert.equal(await finds(d, "quokkaflow"), 1);
    assert.equal(await finds(d, "quokkaabs"), 1);
    await d.evaluate(() => {
      const late = document.createElement("p");
      late.className = "phrase abs";
      late.style.top = "420px";
      late.textContent = "quokkalate";
      document.querySelector("main")!.append(late);
    });
    await frames(d);
    assert.equal(await finds(d, "quokkalate"), 1, "inserted later");
    await d.evaluate(() => {
      const abs = document.querySelector<HTMLElement>("main .abs")!;
      abs.style.top = "380px";
      abs.textContent = "quokkaabs quokkamoved";
      document.querySelector("main")!.append(abs);
    });
    await frames(d);
    assert.equal(await finds(d, "quokkamoved"), 1, "moved later");
    if (d.engine !== "chromium") {
      // Control: without the empty content boxes WebKit finds the copy too.
      await d.evaluate(() => {
        for (const clip of document.querySelectorAll<HTMLElement>("[data-glass-clip]")) {
          clip.style.height = getComputedStyle(clip).paddingBottom;
          clip.style.paddingBottom = "0";
        }
      });
      assert.equal(await finds(d, "quokkaflow"), 2, "control: find no longer sees the copy");
    }
  },

  async "an absolutely positioned image keeps its box in the copy"(d) {
    await d.goto("?find&path=copy");
    await onCopy(d);
    const [page, copy] = await d.evaluate(() => [
      document.querySelector<HTMLImageElement>("main .absimg")!,
      document.querySelector<HTMLImageElement>("[data-glass-copy] .absimg")!,
    ].map(img => ({ height: img.offsetHeight, mark: img.getAttribute("data-glass-mark") })));
    assert.ok(page.height > 0, "the page's image has a box");
    assert.equal(copy.mark, null, "no empty content box on a replaced element");
    assert.ok(Math.abs(copy.height - page.height) < 1, `copy ${copy.height} px against page ${page.height} px`);
  },

  async "the copy follows transform and opacity near the glass and releases the inline values"(d) {
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    const sample = () => d.evaluate(() => new Promise<number[]>(resolve => requestAnimationFrame(() => {
      const [page, copy] = document.querySelectorAll<HTMLElement>(".hazard-animation");
      const a = getComputedStyle(page), b = getComputedStyle(copy);
      resolve([new DOMMatrix(a.transform).e, new DOMMatrix(b.transform).e,
        Number(a.opacity), Number(b.opacity), copy.getAnimations().length]);
    })));
    const first = await sample();
    const later = await until(sample, v => Math.abs(v[0] - first[0]) > 1, "source animation advanced");
    for (const [tx, cx, opacity, copied, animations] of [first, later]) {
      assert.ok(Math.abs(tx - cx) < .5 && Math.abs(opacity - copied) < .035,
        `source transform/opacity ${tx}/${opacity}, copy ${cx}/${copied}`);
      assert.equal(animations, 0, "independent animation in copy");
    }
    await d.evaluate(() => { document.querySelector<HTMLElement>(".hazards")!.style.paddingTop = "800px"; });
    await frames(d);
    const inline = () => d.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-glass-copy] .hazard-animation")!;
      return [el.style.transform, el.style.opacity];
    });
    assert.deepEqual(await inline(), ["", "0.8"], "off-lens copy should recover the page's inline style");
    await d.evaluate(() => { document.querySelector<HTMLElement>(".hazards")!.style.paddingTop = ""; });
    await until(inline, ([transform]) => transform.startsWith("matrix"), "resumed near the glass");
    await d.evaluate(() => { document.querySelector<HTMLElement>(".hazard-animation")!.style.setProperty("animation", "none", "important"); });
    await until(inline, ([transform, opacity]) => !transform && opacity === "0.8", "restored after animation ended");
  },

  async "the copy follows every animated property, and a resizing element far from the glass"(d) {
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    const sample = (selector: string, names: string[]) => d.evaluate(({ selector, names }) => new Promise<string[][]>(resolve => requestAnimationFrame(() => {
      const page = document.querySelector(selector)!, copy = document.querySelector(`[data-glass-copy] ${selector}`)!;
      resolve([page, copy].map(element => names.map(name => getComputedStyle(element).getPropertyValue(name))));
    })), { selector, names });
    const agree = async (selector: string, names: string[], what: string) => {
      const [page, copy] = await until(() => sample(selector, names), ([page, copy]) => String(page) === String(copy), what);
      assert.deepEqual(copy, page, what);
    };
    // Paused halfway: both sides then show one value whatever the frame.
    const run = (selector: string, from: Record<string, string>, to: Record<string, string>) => d.evaluate(({ selector, from, to }) => {
      const element = document.querySelector<HTMLElement>(selector)!;
      element.style.setProperty("animation", "none", "important");
      const animation = element.animate([from, to], 2000);
      animation.pause();
      animation.currentTime = 1000;
    }, { selector, from, to });

    // Next to the glass: individual transforms, colours, a shorthand and sizes.
    await run(".hazard-animation",
      { translate: "0px", scale: "1", rotate: "0deg", backgroundColor: "rgb(255, 0, 0)", width: "16px", margin: "0px", clipPath: "inset(0px)" },
      { translate: "12px", scale: "2", rotate: "40deg", backgroundColor: "rgb(0, 0, 255)", width: "36px", margin: "8px", clipPath: "inset(4px)" });
    const names = ["translate", "scale", "rotate", "background-color", "width", "margin-left", "clip-path"];
    await agree(".hazard-animation", names, "properties of one animation");
    assert.equal((await sample(".hazard-animation", ["translate"]))[1][0], "6px");
    const inline = () => d.evaluate(() => document.querySelector("[data-glass-copy] .hazard-animation")!.getAttribute("style") ?? "");
    // Paused, as when it has ended and fills: nothing changes, so nothing is written.
    const writes = await d.evaluate(async () => {
      const seen: MutationRecord[] = [];
      const observer = new MutationObserver(records => seen.push(...records));
      observer.observe(document.querySelector("[data-glass-copy] .hazard-animation")!, { attributes: true });
      for (let i = 0; i < 5; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      observer.disconnect();
      return seen.length;
    });
    assert.equal(writes, 0, "writes for an animation that stands still");
    await d.evaluate(() => { for (const a of document.querySelector(".hazard-animation")!.getAnimations()) a.cancel(); });
    await until(inline, style => !/translate|background|width|margin|clip/.test(style), "inline values released after the animation");
    await agree(".hazard-animation", names, "values after the animation");

    // An absolutely positioned box keeps its empty content box in the copy.
    await d.evaluate(() => {
      const box = Object.assign(document.createElement("div"), { className: "grows" });
      box.style.cssText = "position:absolute;top:300px;left:40px;width:60px;height:20px;background:teal";
      const far = Object.assign(document.createElement("div"), { className: "opens" });
      far.style.cssText = "height:0;overflow:hidden";
      const main = document.querySelector(".hazards")!.parentElement!;
      main.prepend(far);
      main.append(box);
    });
    await until(() => d.evaluate(() => document.querySelector("[data-glass-copy] .grows")?.getAttribute("data-glass-mark")), mark => mark === "abs", "box marked");
    await run(".grows", { height: "20px" }, { height: "60px" });
    const heights = () => d.evaluate(() => [...document.querySelectorAll<HTMLElement>(".grows")].map(box => [box.offsetHeight, parseFloat(getComputedStyle(box).height)]));
    await until(heights, ([page, copy]) => page[0] === 40 && copy[0] === 40, "absolute box as tall as the page's");

    // Far above the glass, a growing box still moves what lies beneath it.
    await d.evaluate(() => { document.querySelector<HTMLElement>(".opens")!.style.marginTop = "-400px"; });
    await run(".opens", { height: "0px" }, { height: "120px" });
    await agree(".opens", ["height"], "growing box far from the glass");
  },

  // Seen on the iOS 27.0 Simulator: a transform or an opacity changing in the copy
  // redrew only its own box, and the rim kept the old picture. Playwright's WebKit
  // draws the whole page for a screenshot, so check that the lens is redrawn.
  async "a change in the copy has the whole lens drawn again"(d) {
    await d.goto("?find&path=copy");
    await onCopy(d);
    const paint = () => d.evaluate(() => document.querySelector("[data-glass-lens]")!.parentElement!.style.backgroundColor);
    const settled = () => until(async () => { const a = await paint(); await frames(d); return a === await paint(); }, Boolean, "no repaints at rest");
    const changes: Record<string, () => void> = {
      mutation: () => { document.querySelector<HTMLElement>("main p")!.style.transform = "translateX(9px)"; },
      input: () => { document.querySelector("main p")!.append(Object.assign(document.createElement("input"), { id: "typed" })); },
      typed: () => { document.querySelector("#typed")!.dispatchEvent(new Event("input", { bubbles: true })); },
    };
    for (const [name, change] of Object.entries(changes)) {
      await settled();
      const before = await paint();
      await d.evaluate(change);
      await until(paint, now => now !== before, `repaint after ${name}`);
    }
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    const first = await paint();
    await until(paint, now => now !== first, "repaints while an animation runs near the glass");
  },

  async "the canvas copy follows nearby pixels, freezes far away, and catches up on return"(d) {
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    const pixel = () => d.evaluate(() => Array.from(document.querySelector<HTMLCanvasElement>(
      "[data-glass-copy] .hazard-canvas")!.getContext("2d")!.getImageData(0, 0, 1, 1).data));
    assert.deepEqual(await pixel(), [255, 0, 0, 255]);
    await d.evaluate(() => {
      const ctx = document.querySelector<HTMLCanvasElement>(".hazard-canvas")!.getContext("2d")!;
      ctx.fillStyle = "blue"; ctx.fillRect(0, 0, 1, 1);
    });
    await until(pixel, v => v[2] === 255, "live canvas painted blue");
    await d.evaluate(() => {
      document.querySelector<HTMLElement>(".hazards")!.style.paddingTop = "800px";
      document.querySelector<HTMLCanvasElement>(".hazard-canvas")!.getContext("2d")!.clearRect(0, 0, 1, 1);
    });
    await frames(d);
    assert.deepEqual(await pixel(), [0, 0, 255, 255], "distant canvas was redrawn");
    await d.evaluate(() => { document.querySelector<HTMLElement>(".hazards")!.style.paddingTop = ""; });
    await until(pixel, v => v[3] === 0, "returned canvas cleared the old pixels");
  },

  async "the video has a single decoder and its canvas stand-in follows the current frame"(d) {
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    assert.deepEqual(await d.evaluate(() => {
      const el = document.querySelector("[data-glass-copy] .hazard-video")!;
      return [document.querySelectorAll("video").length, el.localName, el.getAttribute("src"),
        el.getAttribute("width"), el.getAttribute("height")];
    }), [1, "canvas", "/hazard-frames.mp4", "48", "24"]);
    const pixel = () => d.evaluate(() => Array.from(document.querySelector<HTMLCanvasElement>(
      "[data-glass-copy] .hazard-video")!.getContext("2d")!.getImageData(4, 4, 1, 1).data));
    await until(pixel, v => v[0] > 200 && v[2] < 50, "red video frame");
    await d.evaluate(() => { document.querySelector("video")!.currentTime = 1.25; });
    await until(pixel, v => v[2] > 200 && v[0] < 50, "blue video frame after seek");
  },

  async "the custom element stays unupgraded and its open shadow tree stays live"(d) {
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    const result = await d.evaluate(async () => {
      const [source, copy] = document.querySelectorAll("hazard-counter");
      const ctor = customElements.get("hazard-counter")! as CustomElementConstructor & { builds: number };
      const a = source.shadowRoot!, b = copy.shadowRoot!;
      const original = b.querySelector("b")!;
      const first = original.textContent;
      const adopted = b.adoptedStyleSheets.includes(a.adoptedStyleSheets[0]);
      const initialColor = getComputedStyle(original).color;
      const replacement = new CSSStyleSheet();
      replacement.replaceSync("b { color: rgb(4, 5, 6) }");
      a.adoptedStyleSheets = [replacement];
      const animation = a.querySelector("b")!.animate([{opacity: .5}, {opacity: .5}], {duration: 2000, iterations: Infinity});
      await animation.ready;
      a.querySelector("b")!.firstChild!.nodeValue = "edited";
      a.querySelector("b")!.className = "changed";
      a.prepend(document.createTextNode("new child"));
      await new Promise(resolve => requestAnimationFrame(resolve));
      return [ctor.builds, copy instanceof ctor, first, b.textContent, original.className,
        original === b.querySelector("b"), adopted, initialColor, getComputedStyle(original).color,
        b.adoptedStyleSheets.includes(replacement), getComputedStyle(original).opacity];
    });
    assert.deepEqual(result, [1, false, "shadow text", "new childedited", "changed", true, true, "rgb(1, 2, 3)", "rgb(4, 5, 6)", true, "0.5"]);
  },

  async "a closed clonable shadow root contributes only light DOM and runs no second constructor"(d) {
    await d.goto("?hazards&path=copy");
    await onCopy(d);
    const state = await d.evaluate(async () => {
      const host = document.createElement("div");
      host.className = "closed-host";
      host.textContent = "light child";
      const root = host.attachShadow({ mode: "closed", clonable: true });
      root.append(document.createElement("hazard-counter"));
      const ctor = customElements.get("hazard-counter")! as CustomElementConstructor & { builds: number };
      const before = ctor.builds;
      document.querySelector("main")!.append(host);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const copy = document.querySelector("[data-glass-copy] .closed-host")!;
      return [copy.textContent, copy.shadowRoot === null, ctor.builds - before];
    });
    assert.deepEqual(state, ["light child", true, 0]);
  },

  async "an unavailable registry drops only the affected copy without upgrading its custom elements"(d) {
    await d.goto("?path=copy&two");
    await onCopy(d);
    const state = await d.evaluate(async () => {
      const far = document.querySelector<HTMLElement>("article.far")!;
      far.style.top = "450px";
      dispatchEvent(new Event("resize"));
      const tick = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      while (!document.querySelector("[data-glass-copy] article")) await tick();
      let built = 0;
      customElements.define("hazard-once", class extends HTMLElement { constructor() { super(); built++; } });
      const descriptor = Object.getOwnPropertyDescriptor(window, "CustomElementRegistry")!;
      try {
        Object.defineProperty(window, "CustomElementRegistry", { ...descriptor, value: undefined });
        document.querySelector("main")!.append(document.createElement("hazard-once"));
        await tick();
        dispatchEvent(new Event("resize"));
        await tick();
        return [built, !!document.querySelector("[data-glass-copy] main"),
          !!document.querySelector("[data-glass-copy] article"), !!document.querySelector("[data-glass-underlay]")];
      } finally { Object.defineProperty(window, "CustomElementRegistry", descriptor); }
    });
    assert.deepEqual(state, [1, false, true, true]);
  },

  async "the copy flattens in-plane 3D, hides fixed elements, clips scrollers and warns once for host hazards"(d) {
    await d.goto("?hazards&identity&path=copy");
    await until(() => d.evaluate(() => !!document.querySelector(".hazard-depth")), Boolean, "hazards mounted");
    const warnings = await d.evaluate(async () => {
      const warnings: string[] = [];
      const warn = console.warn;
      console.warn = (...args) => { warnings.push(args.join(" ")); warn(...args); };
      try {
        document.querySelector<HTMLElement>("[data-glass-member]")!.click();
        // Include a second instance of each hazard, after the first mark pass.
        while (!document.querySelector("[data-glass-copy] .hazard-depth")) await new Promise(resolve => requestAnimationFrame(resolve));
        for (const name of ["depth", "backdrop"]) {
          const el = document.querySelector(".hazard-" + name)!;
          el.after(el.cloneNode(false));
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return warnings;
      } finally { console.warn = warn; }
    });
    assert.equal(warnings.filter(w => w.includes("leaves the page")).length, 1, JSON.stringify(warnings));
    assert.equal(warnings.filter(w => w.includes("nested backdrop-filter")).length, 1, JSON.stringify(warnings));
    const state = await d.evaluate(async () => {
      const copy = document.querySelector("[data-glass-copy]")!;
      const source = document.querySelector(".hazard-scroller")!;
      source.scrollTop = 32;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const plane = copy.querySelector(".hazard-plane")!;
      const matrix = new DOMMatrix(getComputedStyle(plane).transform);
      const scroller = copy.querySelector(".hazard-scroller")!;
      const nested = getComputedStyle(copy.querySelector(".hazard-backdrop")!);
      return [plane.getAttribute("data-glass-mark"), matrix.is2D, matrix.a, matrix.d,
        getComputedStyle(copy.querySelector(".hazard-fixed")!).visibility,
        nested.backdropFilter, nested.filter, nested.willChange,
        getComputedStyle(scroller).overflowY, scroller.scrollTop];
    });
    assert.deepEqual(state, ["flat2d", true, 1.4, 1.6, "hidden", "none", "saturate(1.2)", "auto", "hidden", 32]);
  },

  async "a glass inside its own backdrop stays a hidden empty box through surface changes"(d) {
    await d.goto("?hazards=self&path=copy");
    await onCopy(d);
    const state = await d.evaluate(async () => {
      const surface = document.querySelector<HTMLElement>("[data-glass-surface]")!;
      const copy = surface.querySelector<HTMLElement>("[data-glass-copy] [data-glass-surface]")!;
      const count = surface.querySelectorAll("*").length;
      surface.append(document.createElement("span"));
      surface.style.width = "211px";
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return [document.querySelectorAll("[data-glass-copy]").length, copy.childNodes.length,
        surface.querySelectorAll("*").length - count, getComputedStyle(copy).visibility,
        copy.offsetWidth, copy.offsetHeight, surface.offsetWidth, surface.offsetHeight];
    });
    assert.deepEqual(state.slice(0, 5), [1, 0, 1, "hidden", 211]);
    assert.deepEqual(state.slice(4, 6), state.slice(6));
  },

  async "backdrops outside the span or a screen away are not copied, and come back up to date"(d) {
    await d.goto("?two&path=copy");
    await onCopy(d);
    const copied = () => d.evaluate(() => [...document.querySelectorAll("[data-glass-copy] > *")].map(el => el.localName));
    assert.deepEqual(await copied(), ["main"]);
    await d.evaluate(() => {
      document.querySelector("article.far")!.textContent = "quokkachanged";
      const far = document.querySelector("article.far")!.getBoundingClientRect();
      scrollTo(0, scrollY + far.top - 200);
    });
    await until(copied, names => names.includes("article"), "far backdrop copied once near");
    assert.equal(await d.evaluate(() => document.querySelector("[data-glass-copy] > article")!.textContent), "quokkachanged");
    assert.ok(!(await copied()).includes("aside"), "a backdrop outside the group's span was copied");
    await d.evaluate(() => document.querySelector<HTMLElement>(".unmount")!.click());
    await until(copied, names => !names.includes("article"), "unmounted backdrop's copy removed");
  },
};


// Page-driven motion on the copy path. Taps the pilot's middle member
// (16 pt gaps, so split at rest; widened, it touches both neighbours), then
// optionally taps it again or cancels the transitions once it is a third of the
// way (the first motion's build can hold the page's first frame for 100 ms or
// more), and logs every frame until the glass settles. `gap` is the coverage
// map's alpha halfway between the first two members. The transition runs for
// `motion` ms, not the pilot's 350: how many steps decode in time depends on
// the machine's load, and the check is of the behaviour, not the pacing.
const motion = 4000;
async function pilotMotion(d: Driver, then: "none" | "reverse" | "cancel") {
  await d.goto(`?pilot&path=copy&dur=${motion}`);
  await onCopy(d);
  return d.evaluate(async then => {
    const buttons = [...document.querySelectorAll<HTMLElement>("[data-glass-member]")];
    const lens = () => document.querySelector<HTMLElement>("[data-glass-lens]")!.style.filter;
    const coverage = () => document.querySelector<HTMLElement>("[data-glass-underlay]")!.style.maskImage.slice(5, -2);
    const [a, b] = buttons.map(button => button.getBoundingClientRect());
    const at = { x: (a.right + b.left) / 2, y: (a.top + a.bottom) / 2 };
    const gap = async () => {
      const surface = document.querySelector("[data-glass-surface]")!.getBoundingClientRect();
      const image = new Image();
      image.src = coverage();
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const ratio = image.width / surface.width;
      return context.getImageData(Math.floor((at.x - surface.left) * ratio), Math.floor((at.y - surface.top) * ratio), 1, 1).data[3];
    };
    const before = { gap: await gap(), coverage: coverage(), lens: lens() };
    const animations = () => buttons.flatMap(button => button.getAnimations());
    const start = performance.now();
    buttons[1].click();
    let act = then;
    const moving = new Set<string>();
    let ended = 0;
    await new Promise<void>(resolve => {
      const frame = () => {
        const now = performance.now() - start;
        if (act !== "none" && buttons[1].getBoundingClientRect().width > 108) {
          if (act === "reverse") buttons[1].click();
          else for (const animation of animations()) animation.cancel();
          act = "none";
        }
        if (animations().length) moving.add(lens());
        else ended ||= now;
        // The rest filter, once decoded.
        if (ended && now > ended + 500) resolve();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    moving.delete(before.lens);
    return {
      before, steps: moving.size, ended, gap: await gap(), coverage: coverage(),
      widths: buttons.map(button => Math.round(button.getBoundingClientRect().width)),
      path: document.querySelector("[data-glass-group]")!.getAttribute("data-glass-path"),
    };
  }, then);
}

Object.assign(checks, {
  async "the WebGL2 maps match the CPU maps"(d: Driver) {
    await d.goto("gpu.html");
    type Stats = { mean: number; max: number; over: number };
    type Result = string | Array<{ size: number[] } & Record<"x" | "y" | "highlight" | "coverage", Stats>>;
    const read = () => d.evaluate(() => (window as unknown as { gpuCheck?: Result }).gpuCheck);
    const shapes = (await until(read, Boolean, "GPU check"))!;
    assert.ok(Array.isArray(shapes), `GPU check: ${shapes}`);
    shapes.forEach(({ size: [w, h, cw, ch], ...maps }, n) => {
      assert.deepEqual([w, h], [cw, ch], `shape ${n} size`);
      for (const [name, { mean, max, over }] of Object.entries(maps)) {
        // Capsules (shape 4 is clear glass) and the rounded rectangle (shape 5) match to a level. On a square corner's inside diagonal the
        // two edges tie, and float32 and float64 pick different normals.
        if (n !== 3) assert.ok(max <= 1, `shape ${n} ${name}: largest difference ${max}`);
        else assert.ok(over <= w * h * 0.002 && mean < 0.5, `shape ${n} ${name}: ${over} pixels off by more than a level, mean ${mean}`);
      }
    });
  },

  async "the copy follows a page-driven merge in steps and settles on its rest filter"(d: Driver) {
    const run = await pilotMotion(d, "none");
    assert.equal(run.before.gap, 0, "split at rest");
    assert.ok(run.steps >= 3, `filters shown while the members moved: ${run.steps}`);
    // The motion is not held back while the steps are built.
    assert.ok(run.ended < motion + 250, `transition ended ${Math.round(run.ended)} ms after the tap`);
    assert.deepEqual(run.widths, [96, 128, 96]);
    assert.ok(run.gap > 250, `merged at rest: coverage ${run.gap} between the members`);
    assert.equal(run.path, "copy");
  },

  async "a reversal midway settles back on the start shape's filter"(d: Driver) {
    const run = await pilotMotion(d, "reverse");
    assert.ok(run.steps >= 2, `filters shown while the members moved: ${run.steps}`);
    assert.deepEqual(run.widths, [96, 96, 96]);
    assert.equal(run.gap, 0, "split again");
    // The start shape's maps come back from the cache.
    assert.equal(run.coverage, run.before.coverage);
    assert.equal(run.path, "copy");
  },

  async "a cancel midway settles on the shape the page jumps to"(d: Driver) {
    const run = await pilotMotion(d, "cancel");
    assert.deepEqual(run.widths, [96, 128, 96]);
    assert.ok(run.gap > 250, `merged at rest: coverage ${run.gap} between the members`);
    assert.equal(run.path, "copy");
  },

  // Either would hold up the page as a motion starts: waiting for the GPU's
  // pixels, or encoding the maps of all its steps in one task.
  async "a motion's steps are read back and encoded without holding up the page"(d: Driver) {
    await d.goto("?pilot&path=copy&dur=350");
    await onCopy(d);
    const run = await d.evaluate(async () => {
      const gl = WebGL2RenderingContext.prototype, canvas = HTMLCanvasElement.prototype;
      const { readPixels, clientWaitSync, getBufferSubData } = gl, { toDataURL } = canvas, later = window.setTimeout;
      let reads = 0, blocking = 0, task = 0, ready = false;
      const encoded = new Map<number, number>();
      gl.readPixels = function (...args: unknown[]) {
        reads++;
        if (typeof args[6] !== "number") blocking++; // Into memory, not a buffer.
        return readPixels.apply(this, args as never);
      };
      gl.clientWaitSync = function (...args) {
        const status = clientWaitSync.apply(this, args);
        ready = status === this.ALREADY_SIGNALED || status === this.CONDITION_SATISFIED;
        return status;
      };
      gl.getBufferSubData = function (...args: unknown[]) {
        if (!ready) blocking++; // Collected before the GPU was done.
        ready = false;
        return getBufferSubData.apply(this, args as never);
      };
      canvas.toDataURL = function (...args) {
        encoded.set(task, (encoded.get(task) ?? 0) + 1);
        return toDataURL.apply(this, args);
      };
      window.setTimeout = ((run: () => void, ms?: number) => later(() => { task++; run(); }, ms)) as typeof setTimeout;
      document.querySelectorAll<HTMLElement>("[data-glass-member]")[1].click();
      // Until every step is encoded, however slow the GPU is.
      for (let seen = -1, now = 0; now === 0 || now !== seen;) {
        seen = now;
        await new Promise(resolve => later(resolve, 1500));
        now = [...encoded.values()].reduce((a, b) => a + b, 0);
      }
      Object.assign(gl, { readPixels, clientWaitSync, getBufferSubData });
      Object.assign(canvas, { toDataURL });
      window.setTimeout = later;
      const images = [...encoded.values()];
      return { reads, blocking, images: images.reduce((a, b) => a + b, 0), most: Math.max(...images) };
    });
    assert.ok(run.reads > 0 && run.images > 20, `the motion drew its steps: ${JSON.stringify(run)}`);
    assert.equal(run.blocking, 0, `blocking reads of ${run.reads}`);
    // One shape's: the bend (two images in Chromium), the highlight, the coverage and two outlines.
    assert.ok(run.most <= 6, `images encoded in one task: ${run.most}`);
  },

  // An feImage whose URL is not in WebKit's memory cache loads in a later task,
  // and until then the lens draws unfiltered: the page shows sharp through it.
  async "every filter swapped in finds its images already loaded"(d: Driver) {
    await d.goto("?pilot&path=copy&dur=350");
    await onCopy(d);
    const swapped = await d.evaluate(async () => {
      const images: boolean[] = [];
      const set = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (name, value) {
        if (this.localName === "feImage" && name === "href") {
          const image = new Image();
          image.src = value;
          images.push(image.complete); // At once only from the memory cache.
        }
        set.call(this, name, value);
      };
      const button = document.querySelectorAll<HTMLElement>("[data-glass-member]")[1];
      for (let tap = 0; tap < 6; tap++) {
        button.click();
        await new Promise(resolve => setTimeout(resolve, 900));
      }
      Element.prototype.setAttribute = set;
      return images;
    });
    assert.ok(swapped.length >= 20, `filter images attached: ${swapped.length}`);
    assert.equal(swapped.filter(loaded => !loaded).length, 0, `not loaded of ${swapped.length}`);
  },
});

for (const share of [1, 2 / 3, 0.5]) {
  checks[`the face shows the stripe beneath its centre after a larger line of text at share ${share}`] = d => checkFaceStripe(d, share);
}

// A failure falls back without a retry. Disarm the injected fault before
// exercising each trigger, so an accidental retry is visible as a recovered
// filter or clone.
const disarm = (d: Driver) => d.evaluate(() => { document.documentElement.dataset.fault = ""; });
const errors = (d: Driver) => d.evaluate(() => Number(document.documentElement.dataset.errors));
const resizeMember = (d: Driver, width: number) => d.evaluate(width => {
  document.querySelector<HTMLElement>("[data-glass-member]")!.style.width = width + "px";
}, width);
const remount = (d: Driver, target: "group" | "backdrop") => d.evaluate(target => {
  const buttons = document.querySelectorAll<HTMLButtonElement>(".fault-controls button");
  Array.from(buttons).find(button => button.textContent === "Remount " + target)!.click();
}, target);

for (const [fault, trigger] of [["map", "shape change"], ["decode", "group remount"], ["decode", "variant change"]] as const) {
  checks[`a ${fault} failure frosts the group until a ${trigger}`] = async d => {
    const expected = d.engine === "chromium" ? "backdrop-filter" : "copy";
    await d.goto("?fault=" + fault);
    await until(() => errors(d), count => count === 1, "caught map error");
    assert.equal(await path(d), "frost");
    if (trigger === "shape change") {
      // Fail a second shape in the same group. It still logs only once.
      await resizeMember(d, 201);
      await until(() => d.evaluate(() => document.querySelector<HTMLElement>("[data-glass-surface]")?.offsetWidth),
        w => w === 201, "failed shape measured");
      await frames(d);
      assert.equal(await errors(d), 1);
    }
    await disarm(d);
    await remount(d, "backdrop");
    await d.evaluate(() => {
      document.querySelector<HTMLElement>("[data-glass-group]")!.style.left = "7%";
      dispatchEvent(new Event("resize"));
    });
    await frames(d);
    assert.equal(await path(d), "frost");
    assert.equal(await d.evaluate(() => document.querySelectorAll("filter,[data-glass-copy]").length), 0);
    if (trigger === "group remount") await remount(d, "group");
    else if (trigger === "shape change") await resizeMember(d, 193);
    else {
      const toggle = () => d.evaluate(() => document.querySelector<HTMLElement>("[data-glass-member]")!.click());
      await toggle();
      assert.equal(await path(d), null);
      await toggle();
    }
    await until(() => path(d), p => p === expected, "group recovered");
  };
}

for (const trigger of ["return within a screen", "backdrop remount", "group remount"] as const) {
  checks[`a dropped clone stays on its frost underlay until ${trigger}`] = async d => {
    await d.goto("?fault=copy&path=copy");
    await onCopy(d);
    await until(() => errors(d), count => count === 1, "caught copy error");
    const clones = () => d.evaluate(() => [...document.querySelectorAll("[data-glass-copy] > *")].map(el => el.localName));
    assert.deepEqual(await clones(), ["aside"]);
    const underlay = await d.evaluate(() => {
      const style = getComputedStyle(document.querySelector("[data-glass-underlay]")!);
      return { blur: style.backdropFilter, masked: style.maskImage.startsWith("url("), display: style.display };
    });
    assert.match(underlay.blur, /blur\(/);
    assert.equal(underlay.masked, true);
    assert.notEqual(underlay.display, "none");
    await disarm(d);
    await resizeMember(d, 208);
    await until(() => d.evaluate(() => Number(document.querySelector("feImage")?.getAttribute("width"))
      / Number(document.querySelector<HTMLElement>("[data-glass-group]")?.dataset.glassResolution)),
      w => w === 208, "replacement maps");
    assert.deepEqual(await clones(), ["aside"], "a shape change retried the dropped clone");
    assert.equal(await path(d), "copy");
    if (trigger === "return within a screen") {
      await d.evaluate(() => scrollTo(0, innerHeight * 3));
      await until(clones, c => c.length === 0, "both backdrops more than a screen away");
      await d.evaluate(() => scrollTo(0, 0));
    } else await remount(d, trigger === "backdrop remount" ? "backdrop" : "group");
    await until(clones, c => c.join() === "main,aside", "both clones restored");
    assert.equal(await path(d), "copy");
    assert.equal(await errors(d), 1);
  };
}

for (const share of [1, 0.5]) {
  checks[`the held loupe shows the bar's material, labels and rounded end at share ${share}`] = async d => {
    await d.goto(`?loupe&path=copy&resolution=${share}`);
    const ready = () => d.evaluate(() => !!document.querySelector(".loupe-track [data-glass-group-copy] [data-glass-copy]"));
    await until(ready, Boolean, "nested surface with a page copy");
    // On a dark page the regular bar is lighter. Look inside the clear
    // loupe's face where its own bevel cannot displace these samples.
    const points: Array<[number, number]> = [[208, 183], [224, 175], [238, 175], [246, 200]];
    const material = await until(() => red(d, points), ([face, inside, corner, past]) =>
      face > 90 && inside > 90 && corner < 50 && past < 50, "bar face and round end inside the loupe");
    // Remove just the nested surface. The same interior pixel should now
    // show the dark marked page, even though the real bar is still present.
    await d.evaluate(() => {
      document.querySelector<HTMLElement>("[data-glass-group-copy] > [data-glass-surface]")!.style.visibility = "hidden";
    });
    await until(() => red(d, [points[0]]), ([value]) => value < material[0] - 50, "bar tint came from its copied surface");
    await d.evaluate(() => {
      document.querySelector<HTMLElement>("[data-glass-group-copy] > [data-glass-surface]")!.style.visibility = "";
    });
    const label = await d.evaluate(() => {
      const r = document.querySelector(".loupe-bar span:last-child")!.getBoundingClientRect();
      return { x: Math.ceil(r.left), y: Math.round(r.top + r.height / 2), width: Math.floor(r.width) };
    });
    const row: Array<[number, number]> = Array.from({ length: label.width }, (_, i) => [label.x + i, label.y]);
    const text = await red(d, row);
    await d.evaluate(() => {
      document.querySelector<HTMLElement>("[data-glass-member-copy]")!.style.visibility = "hidden";
    });
    await until(() => red(d, row), bare => bare.filter((v, i) => v > text[i] + 45).length >= 8, "label ink came from the member copy");
  };
}

checks["auto caps the carried bar at 1/2 and the mounted loupe at 2/3"] = async d => {
  await d.goto("?loupe&path=copy&resolution=auto");
  const shares = () => d.evaluate(() => [".loupe-bar", "#drag-track"].map(s =>
    document.querySelector<HTMLElement>(s)?.dataset.glassResolution));
  // At Apple's layout size the loupe fits its clear budget at 3x, but auto stops at 2/3.
  await until(() => d.evaluate(() => !!document.querySelector(".loupe-knob")), Boolean, "mounted knob");
  await d.evaluate(() => {
    Object.assign(document.querySelector<HTMLElement>(".loupe-knob")!.style, { width: "98px", height: "54px" });
  });
  await until(shares, ([bar, loupe]) => bar === "0.5" && loupe === "0.6666666666666666", "held shares");
  await d.evaluate(() => document.querySelector<HTMLButtonElement>(".loupe-knob")!.click());
  await until(() => d.evaluate(() => document.querySelector("#drag-track > [data-glass-surface]")?.getAttribute("data-glass-loupe-surface")),
    phase => phase === "rest", "resting loupe");
  assert.deepEqual(await shares(), ["0.5", "0.6666666666666666"], "both warm surfaces keep their shares");
  await d.goto("?loupe&path=copy&resolution=auto&withoutLoupe");
  const ratio = await d.evaluate(() => devicePixelRatio);
  const expected = [1, 2 / 3, 0.5].find(share => 200 * 64 * (ratio * share) ** 2 <= 100_000) ?? 0.5;
  await until(shares, ([bar]) => bar === String(expected), "bar alone");
};

checks["the loupe follows a scripted drag before paint and reuses its maps"] = async d => {
  await d.goto("?loupe&path=copy");
  await until(() => d.evaluate(() => !!document.querySelector(".loupe-track [data-glass-loupe-ready]")), Boolean, "held loupe");
  const state = await d.evaluate(async () => {
    const knob = document.querySelector<HTMLElement>(".loupe-knob")!;
    const surface = document.querySelector<HTMLElement>(".loupe-track > [data-glass-surface]")!;
    const ids = new Set<string>();
    let worst = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => {
        knob.style.transform = `translate(${Math.sin(i) * 100}px, ${i % 7 * 5}px)`;
        resolve();
      }));
      // Read after host writes and their mutation observers, before next paint.
      await Promise.resolve();
      const a = knob.getBoundingClientRect(), b = surface.getBoundingClientRect();
      worst = Math.max(worst, Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2));
      ids.add(surface.querySelector(":scope > svg filter")!.id);
    }
    return { worst: worst * devicePixelRatio, filters: ids.size };
  });
  assert.ok(state.worst <= 1, `loupe centre missed its member by ${state.worst} device px`);
  assert.equal(state.filters, 1, "pure translation replaced the filter");
};

checks["a held loupe rebuilds a scripted change of shape without a transition or warning"] = async d => {
  await d.goto("?loupe&path=copy");
  await until(() => d.evaluate(() => !!document.querySelector(".loupe-track [data-glass-loupe-ready]")), Boolean, "held loupe");
  const result = await d.evaluate(async () => {
    const messages: string[] = [];
    const warn = console.warn;
    console.warn = (...args) => { messages.push(args.join(" ")); warn(...args); };
    try {
      const knob = document.querySelector<HTMLElement>(".loupe-knob")!;
      const surface = knob.parentElement!.querySelector<HTMLElement>(":scope > [data-glass-surface]")!;
      const filters = new Set<string>();
      for (let i = 0; i < 36; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        knob.style.width = (180 + i) + "px";
        filters.add(surface.querySelector(":scope > svg filter")!.id);
      }
      return { warnings: messages.filter(message => message.includes("without a CSS transition")), filters: filters.size };
    } finally { console.warn = warn; }
  });
  assert.ok(result.filters > 1, "no new shape was shown during motion");
  assert.deepEqual(result.warnings, []);
  await until(() => d.evaluate(() => {
    const track = document.querySelector<HTMLElement>("#drag-track")!;
    return Number(track.querySelector('feImage[result="coverage"]')!.getAttribute("width")) / Number(track.dataset.glassResolution);
  }), width => Math.abs(width - 215 * 1.214) < 0.02, "final drawn held shape");
};

checks["Find counts each tab once through a held loupe and its exit preserves the member"] = async d => {
  await d.goto("?loupe&path=copy");
  await until(() => d.evaluate(() => document.querySelector("[data-glass-member-copy]")?.textContent), value => !!value?.includes("QuokkaWest"), "label copy");
  for (const label of ["QuokkaEast", "QuokkaWest"]) assert.equal(await finds(d, label), 1, label);
  const state = await d.evaluate(async () => {
    const knob = document.querySelector<HTMLButtonElement>(".loupe-knob")!;
    const next = () => new Promise(resolve => requestAnimationFrame(resolve));
    knob.focus();
    const states = [knob.dataset.glassLoupe ?? "rest"];
    knob.click();
    await next();
    states.push(knob.dataset.glassLoupe ?? "rest");
    await new Promise(resolve => setTimeout(resolve, 300));
    states.push(knob.dataset.glassLoupe ?? "rest");
    return { states, focused: document.activeElement === knob, surface: !!knob.parentElement!.querySelector("[data-glass-surface]") };
  });
  assert.deepEqual(state, { states: ["held", "leaving", "rest"], focused: true, surface: true });
};

checks["a loupe copies each overlapping group in DOM order and excludes other loupes"] = async d => {
  await d.goto("?loupe&groups&path=copy");
  const copied = () => d.evaluate(() => [...document.querySelectorAll("#drag-track [data-glass-group-copy]")]
    .map(group => group.querySelector("[data-glass-member-copy]")?.textContent));
  const labels = ["QuokkaEastQuokkaWest", "QuokkaSouth"];
  await until(copied, values => JSON.stringify(values) === JSON.stringify(labels), "both underlying groups");
  const move = (y: number) => d.evaluate(y => {
    document.querySelector<HTMLElement>("#drag-track > .loupe-knob")!.style.translate = `0 ${y}px`;
  }, y);
  await move(190);
  await until(copied, values => values.length === 1 && values[0] === labels[1], "first group left");
  await move(0);
  await until(copied, values => JSON.stringify(values) === JSON.stringify(labels), "first group returned under second");
};

// What Apple's glass tinted (0, 136, 255) shows over flat pages on iOS 27.0.
const tinted: Record<string, Array<[page: string, shown: number[]]>> = {
  "scheme=light": [["#000", [0, 106, 206]], ["#c0c0c0", [0, 129, 243]], ["#fff", [0, 136, 254]]],
  "scheme=dark": [["#000", [0, 136, 255]], ["#c0c0c0", [25, 145, 250]], ["#fff", [29, 147, 250]]],
  "variant=clear&scheme=light": [["#000", [0, 81, 166]], ["#c0c0c0", [0, 126, 239]]],
};
export async function checkTint(d: Driver, path: "backdrop-filter" | "copy") {
  for (const [look, pages] of Object.entries(tinted)) {
    // A custom property, set after the group mounted, as a theme switch does.
    await d.goto(`?${look}&path=${path}&tint=var(--accent, red)`);
    await until(() => d.evaluate(() => document.querySelector("[data-glass-group]")?.getAttribute("data-glass-path")), value => value === path, path);
    await d.evaluate(() => document.documentElement.style.setProperty("--accent", "rgb(0 136 255)"));
    const m = await member(d);
    for (const [page, shown] of pages) {
      await d.evaluate(page => { document.querySelector("main")!.style.background = page; }, page);
      await until(() => rgb(d, [[m.x, m.y]]), ([pixel]) => shown.every((v, c) => Math.abs(pixel[c] - v) <= 4), `${look} over ${page}, Apple's ${shown}`);
    }
  }
}

checks["a tint shows Apple's colours, follows how bright the page is and follows its custom property"] = d => checkTint(d, "copy");

export async function checkNativeBar(d: Driver) {
  for (const path of ["backdrop-filter", "copy"]) {
    await d.goto(`?loupe&nativebar&path=${path}`);
    await until(() => d.evaluate(() => [".loupe-bar", ".loupe-track"].map(s => document.querySelector<HTMLElement>(s)?.dataset.glassPath)),
      ([bar, loupe]) => bar === "backdrop-filter" && loupe === path, "delivery paths");
    await until(() => red(d, [[208, 183], [238, 175]]), ([inside, corner]) => inside > 90 && corner < 50, "native bar under the loupe");
    assert.equal(await d.evaluate(() => document.querySelectorAll("[data-glass-group-copy]").length), path === "copy" ? 1 : 0);
  }
}

// A loupe's fallback is its rim and fill with no blur; groups keep frost.
for (const [name, query] of [["frost path", "?loupe&path=frost"], ["map failure", "?loupe&path=copy&fault=map"]]) {
  checks[`a held loupe on the ${name} draws its rim and fill unblurred beside a frosted group`] = async d => {
    await d.goto(query);
    const read = () => d.evaluate(() => [".loupe-bar", ".loupe-track"].map(s => {
      // Safari's navigation returns before React renders.
      const group = document.querySelector<HTMLElement>(s);
      const surface = group?.querySelector<HTMLElement>(":scope > [data-glass-surface]");
      const style = surface && getComputedStyle(surface);
      // A loupe waiting for its first copy-path maps also reads as frost, hidden.
      return { path: group?.dataset.glassPath, loupe: surface?.dataset.glassLoupeSurface, measured: !!group && !group.hasAttribute("data-glass-unmeasured"),
        waiting: !!surface?.hasAttribute("data-glass-loupe-copy"),
        blur: style && (style.backdropFilter || style.getPropertyValue("-webkit-backdrop-filter")),
        fill: style?.backgroundColor, ring: style?.boxShadow, opacity: style?.opacity };
    }));
    const [bar, loupe] = await until(read, ([bar, loupe]) => bar.path === "frost" && loupe.path === "frost"
      && loupe.loupe === "held" && bar.measured && loupe.measured && !loupe.waiting, "both groups on frost");
    assert.match(bar.blur!, /blur/, "the bar keeps its frost");
    assert.equal(await d.evaluate(() => document.querySelectorAll("feDisplacementMap").length), 0, "no split on frost");
    assert.equal(loupe.blur, "none", "the loupe does not blur");
    assert.equal(loupe.fill, bar.fill, "the loupe keeps the light fill");
    assert.match(loupe.ring!, /inset/, "the loupe keeps its rim");
    assert.equal(loupe.opacity, "1");
  };
}

// Scan the same black line at both straight rims. Its blue-channel shadow is
// yellow, its red-channel shadow cyan. The unbent line is achromatic.
async function colourOrder(d: Driver) {
  const { x, top, bottom } = await d.evaluate(() => {
    const r = document.querySelector(".loupe-knob")!.getBoundingClientRect();
    return { x: (r.left + r.right) / 2, top: r.top, bottom: r.bottom };
  });
  const points: Array<[number, number]> = [];
  for (const y of [top + 2, bottom - 3])
    for (let dx = -24; dx <= 24; dx++) points.push([x + dx, y]);
  const pixels = await rgb(d, points);
  return [0, 49].map(offset => {
    const row = pixels.slice(offset, offset + 49);
    const yellow = row.map(([r, g, b]) => Math.min(r, g) - b);
    const cyan = row.map(([r, g, b]) => Math.min(g, b) - r);
    return {
      yellowX: x - 24 + yellow.indexOf(Math.max(...yellow)), cyanX: x - 24 + cyan.indexOf(Math.max(...cyan)),
      contrast: Math.min(Math.max(...yellow), Math.max(...cyan)),
    };
  });
}

checks["the loupe splits a vertical line along its rim and reduces the span with the unlift"] = async d => {
  for (const path of d.engine === "chromium" ? ["copy", "backdrop-filter"] : ["copy"]) {
    await d.motion?.(false);
    const query = `?loupe&splitprobe&path=${path}&resolution=1`;
    await d.goto(query + (d.motion ? "" : "&testmotion=allow"));
    const scale = () => d.evaluate(() => Number(document.querySelector('#drag-track [result="b-bent"]')?.getAttribute("scale")));
    await until(scale, value => value > 0, "decoded split filter");
    await until(() => d.evaluate(() => document.querySelector<HTMLElement>(".loupe-knob")?.style.scale),
      value => value === "1.214 1.352", "settled held size");
    // The speed estimate settles independently of the CSS lift spring.
    await until(scale, value => value === 30.28, "held split at rest at 160 × 1.352 pt");
    const counts = await d.evaluate(() => [".loupe-bar", "#drag-track"].map(selector =>
      document.querySelector(selector)!.querySelectorAll("feDisplacementMap").length));
    assert.deepEqual(counts, [1, 7], "only the loupe adds six colour passes");
    const [top, bottom] = await until(() => colourOrder(d), rows => rows.every(row => row.contrast > 50), "yellow and cyan at both rims");
    assert.ok(top.yellowX < top.cyanX && bottom.cyanX < bottom.yellowX, JSON.stringify({ top, bottom }));
    console.log(d.engine, path, "rim peaks (CSS px)", { top, bottom });
    await d.evaluate(() => scrollTo(0, 100));
    await frames(d);
    assert.equal(await scale(), 30.28, "scrolling the page leaves the held level alone");
    await d.evaluate(() => {
      scrollTo(0, 0);
      document.getElementById("fixture")!.style.transform = "translateX(16px)";
    });
    await frames(d);
    assert.equal(await scale(), 30.28, "translation shared with the parent leaves the held level alone");
    const move = await d.evaluate(async () => {
      const track = document.querySelector<HTMLElement>("#drag-track")!;
      const pass = () => track.querySelector('[result="b-bent"]');
      const scale = () => Number(pass()?.getAttribute("scale"));
      const id = track.querySelector("filter")!.id;
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      // Drive a physical speed for several smoothing intervals. Six frames
      // can be less than one interval on a fast display.
      const start = performance.now();
      let level = 0;
      while (performance.now() - start < 320) {
        track.style.translate = (performance.now() - start) * 0.4 + "px";
        await frame();
        const height = Number(track.querySelector('feImage[result="coverage"]')!.getAttribute("height"));
        level = Math.max(level, scale() / height);
      }
      const moving = scale();
      const same = id === track.querySelector("filter")!.id;
      const exit: number[] = [];
      const observer = new MutationObserver(() => {
        if (track.querySelector(".loupe-knob")?.getAttribute("data-glass-loupe") === "leaving") exit.push(scale());
      });
      observer.observe(track, { attributes: true, subtree: true });
      track.querySelector<HTMLButtonElement>(".loupe-knob")!.click();
      await new Promise(resolve => setTimeout(resolve, 300));
      observer.disconnect();
      return { level, moving, same, exit };
    });
    assert.ok(move.level > 0.184 && move.level < 0.191, JSON.stringify(move));
    assert.equal(move.same, true, "changing speed keeps the filter id");
    assert.ok(move.exit.some(span => span > 0 && span < move.moving / 2), "the split ramps down during the visible exit");
    await until(() => d.evaluate(() => document.querySelectorAll("#drag-track feDisplacementMap").length),
      count => count === 1, "only the warm base bend remains after release");

    if (d.motion) {
      await d.evaluate(() => document.querySelector<HTMLButtonElement>(".loupe-knob")!.click());
      await until(scale, value => value > 0, "re-held split");
      await d.motion(true);
    } else await d.goto(query + "&testmotion=reduce");
    await until(() => d.evaluate(() => document.querySelectorAll("#drag-track feDisplacementMap").length),
      count => count === 1, "Reduce Motion leaves only the base bend");
  }
};

checks["a loupe without the colour split bends the line and keeps it grey, and a host can replace its shadow"] = async d => {
  for (const path of d.engine === "chromium" ? ["copy", "backdrop-filter"] : ["copy"]) {
    await d.motion?.(false);
    await d.goto(`?loupe&splitprobe&nosplit&path=${path}&resolution=1` + (d.motion ? "" : "&testmotion=allow"));
    await until(() => d.evaluate(() => document.querySelector<HTMLElement>(".loupe-knob")?.style.scale),
      value => value === "1.214 1.352", "settled held size");
    await until(() => d.evaluate(() => document.querySelector("#drag-track")!.querySelectorAll("feDisplacementMap").length),
      count => count === 1, "only the bend, with motion allowed");
    await frames(d);
    for (const row of await colourOrder(d)) assert.ok(row.contrast < 6, `${path}: colour at the rim: ${JSON.stringify(row)}`);
    const shadow = () => d.evaluate(() => getComputedStyle(document.querySelector("#drag-track > [data-glass-surface]")!, "::after").boxShadow);
    assert.match(await shadow(), /rgba\(0, 0, 0, 0\.14\)/, "the lift shadow by default");
    await d.evaluate(() => document.querySelector<HTMLElement>("#drag-track")!.style.setProperty("--glass-loupe-shadow", "none"));
    assert.equal(await shadow(), "none", "the host's shadow");
  }
};

checks["a warm loupe draws on its first held frame and squashes alike in both directions without building maps"] = async d => {
  await d.motion?.(false);
  for (const path of d.engine === "chromium" ? ["copy", "backdrop-filter"] : ["copy"]) {
    await d.goto(`?loupe&rest&splitprobe&testmotion=allow&path=${path}&resolution=1`);
    await until(() => d.evaluate(() => {
      const track = document.querySelector<HTMLElement>("#drag-track");
      return !!track?.querySelector('filter feImage[result="coverage"]') &&
        (track.dataset.glassPath !== "copy" || !!track.querySelector("[data-glass-loupe-ready] [data-glass-copy]"));
    }), Boolean, "warm maps and page copy");
    const result = await d.evaluate(async () => {
      const track = document.getElementById("drag-track")!;
      const knob = track.querySelector("button")!;
      const surface = track.querySelector<HTMLElement>(":scope > [data-glass-surface]")!;
      const filter = surface.querySelector("filter")!;
      const lens = surface.querySelector("[data-glass-lens]");
      const copy = lens?.querySelector("[data-glass-copy]");
      const attachment = () => lens ? getComputedStyle(lens).filter : getComputedStyle(surface).backdropFilter;
      const size = () => {
        const coverage = surface.querySelector('filter [result="coverage"]')!;
        return { w: Number(coverage.getAttribute("width")), h: Number(coverage.getAttribute("height")),
          bend: Number(filter.querySelector("feDisplacementMap")!.getAttribute("scale")) };
      };
      const rest = { phase: surface.dataset.glassLoupeSurface, visibility: getComputedStyle(surface).visibility, filter: attachment() };
      let builds = 0, decodes = 0;
      const encode = HTMLCanvasElement.prototype.toDataURL, decode = HTMLImageElement.prototype.decode;
      HTMLCanvasElement.prototype.toDataURL = function(...args) { builds++; return encode.apply(this, args); };
      HTMLImageElement.prototype.decode = function() { decodes++; return decode.call(this); };
      const raf = window.requestAnimationFrame;
      const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
      try {
        knob.click();
        await frame();
        const first = { phase: surface.dataset.glassLoupeSurface, visibility: getComputedStyle(surface).visibility,
          opacity: Number(getComputedStyle(surface).opacity), filter: attachment(), bend: Number(filter.querySelector("feDisplacementMap")!.getAttribute("scale")),
          span: Number(surface.querySelector('[result="b-bent"]')?.getAttribute("scale")) };
        const deadline = performance.now() + 3000;
        while (knob.style.scale !== "1.214 1.352" && performance.now() < deadline) await frame();
        const held = size();
        // A long frame advances the library's model by at most 50 ms (advanceLoupe).
        // Show every callback that clock, so slow frames cannot carry the knob
        // past the screen's edge, where the copy is dropped.
        let seen: number | undefined, lag = 0;
        window.requestAnimationFrame = cb => raf(now => {
          lag += Math.max(0, now - (seen ?? now) - 50);
          seen = now;
          cb(now - lag);
        });
        // Each drag continues from where the knob is: a jump would read as a
        // velocity spike and swamp the squash's low-pass.
        const drag = async (direction: number) => {
          const origin = parseFloat(knob.style.translate) || 0;
          const start = await frame();
          let flat = size(), tall = flat;
          for (let now = start; now - start < 1400;) {
            now = await frame();
            // Move for 200 ms, then stop for long enough to settle.
            knob.style.translate = `${origin + direction * Math.min(now - start, 200)}px`;
            const drawn = size();
            if (drawn.h < flat.h) flat = drawn;
            if (drawn.h > tall.h) tall = drawn;
          }
          return { flat, tall };
        };
        const right = await drag(1);
        const left = await drag(-1);
        return { rest, first, held, right, left, builds, decodes, sameFilter: filter === track.querySelector("filter"),
          sameCopy: copy === track.querySelector("[data-glass-lens]")?.querySelector("[data-glass-copy]") };
      } finally {
        window.requestAnimationFrame = raf;
        HTMLCanvasElement.prototype.toDataURL = encode;
        HTMLImageElement.prototype.decode = decode;
      }
    });
    assert.deepEqual(result.rest, { phase: "rest", visibility: "hidden", filter: "none" });
    assert.equal(result.first.phase, "held");
    assert.equal(result.first.visibility, "visible");
    assert.equal(result.first.opacity, 1);
    assert.match(result.first.filter, /url\(/);
    assert.ok(result.first.bend > 0 && result.first.span > 0, JSON.stringify(result.first));
    assert.ok(Math.abs(result.held.w - 180 * 1.214) < 0.02 && Math.abs(result.held.h - 160 * 1.352) < 0.02, JSON.stringify(result));
    for (const { flat, tall } of [result.right, result.left]) {
      assert.ok(flat.w > result.held.w * 1.03 && flat.h < result.held.h * 0.95, JSON.stringify(result));
      assert.ok(tall.w < result.held.w * 0.97 && tall.h > result.held.h * 1.05, JSON.stringify(result));
    }
    for (const { bend } of [result.right.flat, result.right.tall, result.left.flat, result.left.tall])
      assert.ok(Math.abs(bend / result.held.bend - 1) < 0.08, `a squashed lens keeps the held bend: ${JSON.stringify(result)}`);
    assert.equal(result.builds, 0);
    assert.equal(result.decodes, 0);
    assert.ok(result.sameCopy && result.sameFilter);

    await d.evaluate(() => {
      const knob = document.querySelector<HTMLButtonElement>("#drag-track > .loupe-knob")!;
      knob.style.translate = "";
      knob.click();
    });
    await until(() => d.evaluate(() => document.querySelector("[data-glass-loupe-surface]")?.getAttribute("data-glass-loupe-surface")),
      phase => phase === "rest", "resting before first-frame pixel probe");
    // Hold the next animation callbacks until the screenshot has been read.
    // The browser can still paint and the host still commits its hold normally.
    await d.evaluate(async () => {
      const raf = window.requestAnimationFrame;
      const release = new Promise<void>(resolve => window.addEventListener("resume-loupe", () => resolve(), { once: true }));
      window.requestAnimationFrame = cb => raf(() => { void release.then(() => raf(cb)); });
      try {
        document.querySelector<HTMLButtonElement>("#drag-track > .loupe-knob")!.click();
        await new Promise(resolve => raf(resolve));
      } finally { window.requestAnimationFrame = raf; }
    });
    try {
      const first = await d.evaluate(() => {
        const track = document.querySelector("#drag-track")!;
        const knob = track.querySelector<HTMLElement>(".loupe-knob")!;
        const r = knob.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, x: (r.left + r.right) / 2, phase: knob.dataset.glassLoupe, scale: knob.style.scale,
          bend: track.querySelector("feDisplacementMap")?.getAttribute("scale"), split: track.querySelector('[result="b-bent"]')?.getAttribute("scale") };
      });
      const pixels: Array<[number, number]> = [];
      for (const rim of [first.top, first.bottom]) {
        for (let dy = -6; dy <= 6; dy++) for (let dx = -5; dx <= 5; dx++) pixels.push([first.x + dx, rim + dy]);
      }
      const colours = await rgb(d, pixels);
      const chroma = Math.max(...colours.map(c => Math.max(...c) - Math.min(...c)));
      assert.ok(chroma > 5, `first held rim has no colour: ${JSON.stringify({ first, chroma })}`);
    } finally { await d.evaluate(() => { dispatchEvent(new Event("resume-loupe")); }); }
  }
};

/** Image pixels per displayed device pixel: a group's overlay images and its filter's coverage map. */
async function rimDensity(d: Driver, group: string) {
  return d.evaluate(async group => {
    const g = document.querySelector<HTMLElement>(group)!;
    const surface = g.querySelector<HTMLElement>(":scope > [data-glass-surface]")!;
    const load = async (src: string) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image.naturalWidth;
    };
    const across = (element: Element, natural: number) =>
      Math.round(100 * natural / (element.getBoundingClientRect().width * devicePixelRatio)) / 100;
    const side = surface.querySelector<HTMLImageElement>(":scope > [data-glass-side]")!;
    const highlight = surface.querySelector<HTMLImageElement>(":scope > [data-glass-highlight]")!;
    const underlay = surface.querySelector<HTMLElement>(":scope > [data-glass-underlay]")!;
    const mask = /url\("?([^")]*)"?\)/.exec(underlay.style.maskImage || underlay.style.webkitMaskImage)![1];
    const coverage = g.querySelector('filter [result="coverage"]')!.getAttribute("href")!;
    return {
      share: Number(g.dataset.glassResolution),
      side: across(side, await load(side.src)), highlight: across(highlight, await load(highlight.src)),
      mask: across(underlay, await load(mask)), filter: across(surface, await load(coverage)),
    };
  }, group);
}

// The outline, highlight and underlay mask are laid over the filter,
// so a group below share 1 draws them at full density once at rest.
checks["a resting copy-path group below share 1 draws its rim images at full density"] = async d => {
  for (const [query, group] of [["?path=copy&resolution=0.5", "[data-glass-group]"], ["?loupe&path=copy&resolution=auto", ".loupe-bar"]]) {
    await d.goto(query);
    await until(() => d.evaluate(group => !!document.querySelector(`${group} filter [result="coverage"]`), group), Boolean, `rest filter (${query})`);
    const density = await until(() => rimDensity(d, group),
      ({ side, highlight, mask }) => [side, highlight, mask].every(value => value >= 0.95), `full-density rim images (${query})`);
    assert.equal(density.share, 0.5, JSON.stringify(density));
    assert.ok(density.filter > 0.45 && density.filter < 0.55, `the filter stays at its share: ${JSON.stringify(density)}`);
  }
};
