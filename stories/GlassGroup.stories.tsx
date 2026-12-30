import { useState, type CSSProperties } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Glass, GlassGroup } from "liquid-glazz";
import { hover, spring } from "motion";

const meta = {
  title: "Glass/GlassGroup",
  component: GlassGroup,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component: "One glass group: one surface and one material behind its `Glass` members. "
          + "Members closer than `spacing` merge into one shape. Use the Backdrop toolbar to change the content behind the glass, and scroll the canvas to see it bend.",
      },
    },
  },
  args: { variant: "regular", spacing: 8, deliveryPath: "auto", resolution: "auto" },
  argTypes: {
    variant: {
      control: "inline-radio",
      options: ["regular", "clear", "identity"],
      description: "The material. `identity` renders no surface, filter or copy; the members stay as laid out.",
      table: { type: { summary: '"regular" | "clear" | "identity"' }, defaultValue: { summary: '"regular"' } },
    },
    spacing: {
      control: { type: "range", min: 0, max: 40, step: 1 },
      description: "Members closer than this many CSS pixels merge (Apple's container spacing).",
      table: { type: { summary: "number" }, defaultValue: { summary: "8" } },
    },
    scheme: {
      control: "inline-radio",
      options: ["page", "light", "dark"],
      mapping: { page: undefined },
      description: "Light or dark material. Without it the group follows the page's used colour scheme, live.",
      table: { type: { summary: '"light" | "dark"' }, defaultValue: { summary: "the page's colour scheme" } },
    },
    tint: {
      control: "color",
      description: "Colours the glass, one tint per group. Any CSS colour; its alpha mixes it with the untinted glass.",
      table: { type: { summary: "CSS colour" } },
    },
    deliveryPath: {
      control: "inline-radio",
      options: ["auto", "backdrop-filter", "copy", "frost"],
      description: "Forces a delivery path. `auto` picks `backdrop-filter` on Chromium and `copy` on WebKit. Reduced transparency (frost) and forced colours (solid) always win.",
      table: { type: { summary: '"auto" | "backdrop-filter" | "copy" | "frost"' }, defaultValue: { summary: '"auto"' } },
    },
    resolution: {
      control: "select",
      options: ["auto", 1, 0.67, 0.5, 0.25],
      description: "Share of device pixels the copy path filters at (0.25–1). No effect on the other paths.",
      table: { type: { summary: '"auto" | number' }, defaultValue: { summary: '"auto"' } },
    },
    asChild: {
      control: false,
      description: "Merge the group onto its single child element instead of rendering a `div`.",
      table: { type: { summary: "boolean" }, defaultValue: { summary: "false" } },
    },
    children: { control: false, table: { disable: true } },
  },
  render: args => (
    <GlassGroup {...args}>
      <Glass asChild><button type="button" className="lg-capsule lg-wide">Liquid glass</button></Glass>
    </GlassGroup>
  ),
} satisfies Meta<typeof GlassGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

const hoverSpring = { "--lg-hover-spring": spring(0.18, 0.17).toString() } as CSSProperties;

function bindHover(button: HTMLButtonElement | null) {
  if (!button) return;
  const stop = hover(button, () => {
    button.setAttribute("data-hovered", "");
    return () => button.removeAttribute("data-hovered");
  });
  return () => {
    stop();
    button.removeAttribute("data-hovered");
  };
}

/** Every prop is live in the Controls panel. Hover a button to grow its glass shape. */
export const Playground: Story = {
  render: args => (
    <GlassGroup asChild {...args}>
      <nav className="lg-row lg-hover" aria-label="Toolbar" style={hoverSpring}>
        {["Back", "Share", "More"].map(label =>
          <Glass asChild key={label}>
            <button ref={bindHover} type="button" className="lg-capsule" style={args.tint ? { color: "#fff" } : undefined}>{label}</button>
          </Glass>)}
      </nav>
    </GlassGroup>
  ),
};

/** The default material: a frosted, lit glass that bends the content behind it. */
export const Regular: Story = { args: { variant: "regular" } };

/** Deeper refraction with almost no frost. Over bright content the host dims its own media. */
export const Clear: Story = { args: { variant: "clear" } };

/** No glass at all: the members keep their layout and focus, so a group can switch glass off and on. */
export const Identity: Story = { args: { variant: "identity" } };

/** Each variant in its own group over the same backdrop. */
export const AllVariants: Story = {
  parameters: { controls: { exclude: ["variant"] } },
  render: args => <>
    {(["regular", "clear", "identity"] as const).map(variant =>
      <div className="lg-row" key={variant} style={{ flexDirection: "column" }}>
        <span className="lg-label">{variant}</span>
        <GlassGroup {...args} variant={variant}>
          <Glass asChild><button type="button" className="lg-capsule lg-wide">{variant}</button></Glass>
        </GlassGroup>
      </div>)}
  </>,
};

/** Members 4 px apart merge into one shape at the default spacing. Drag `spacing` below 4 to split them. */
export const Merged: Story = { render: Playground.render };

/** With `spacing` at 0 the same members stay separate shapes sharing one material. */
export const Separate: Story = { args: { spacing: 0 }, render: Playground.render };

/** Tinted glass follows how bright the page beneath it is, as Apple's does. Use it for a main action. */
export const Tinted: Story = { args: { tint: "#0088ff" }, render: Playground.render };

export const LightScheme: Story = { args: { scheme: "light" } };

export const DarkScheme: Story = { args: { scheme: "dark" } };

/** The fallback: a plain blur with a lit rim. It is what reduced transparency shows. */
export const Frost: Story = { args: { deliveryPath: "frost" } };

/** The WebKit path, forced: the glass filters a patched copy of the marked content. Runs in Chromium too. */
export const CopyPath: Story = { args: { deliveryPath: "copy" } };

/** The copy path at half the device resolution, cheaper for Safari's CPU filters. */
export const HalfResolution: Story = { args: { deliveryPath: "copy", resolution: 0.5 } };

/**
 * The library drives no motion of its own: the page widens a member with a CSS transition and the
 * group follows, merging with its neighbours. Click a member. The transition is removed under reduced motion.
 */
export const Motion: Story = {
  render: function Render(args) {
    const [wide, setWide] = useState<number | null>(null);
    return (
      <GlassGroup asChild {...args}>
        <nav className="lg-row lg-motion" aria-label="Toolbar" style={{ gap: 12 }}>
          {["One", "Two", "Three"].map((label, i) =>
            <Glass asChild key={label}>
              <button type="button" className="lg-capsule" aria-pressed={wide === i}
                onClick={() => setWide(old => old === i ? null : i)}>{label}</button>
            </Glass>)}
        </nav>
      </GlassGroup>
    );
  },
};
