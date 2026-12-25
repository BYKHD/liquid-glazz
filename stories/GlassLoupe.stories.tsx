import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Glass, GlassGroup, GlassLoupe } from "liquid-glazz";

const meta = {
  title: "Glass/GlassLoupe",
  component: GlassLoupe,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component: "A loupe: clear glass of its own over one control, shown only while the host holds it. "
          + "While `held` it lifts, and as the host moves it, it stretches and splits colour; on release it fades over 200 ms. "
          + "Its single child element is the member. It must sit outside any `GlassGroup` and never merges with one.",
      },
    },
  },
  args: { held: true, bend: "bevel", split: true, deliveryPath: "auto", resolution: "auto" },
  argTypes: {
    held: {
      control: "boolean",
      description: "The host's signal that the loupe is held or dragged. The library plays the lift while true and the exit after it turns false.",
      table: { type: { summary: "boolean" }, defaultValue: { summary: "false" } },
    },
    bend: {
      control: "inline-radio",
      options: ["bevel", "fold"],
      description: "Use bevel for a slider's knob, or fold for a tab bar's lens or a switch's thumb, as measured on Apple's. "
        + "A bevel enlarges what lies beneath; a fold shrinks it.",
      table: { type: { summary: '"bevel" | "fold"' }, defaultValue: { summary: '"bevel"' } },
    },
    split: {
      control: "boolean",
      description: "Whether the held rim splits colour, as Apple's tab-bar lens does. Its switch thumb and slider knob do not.",
      table: { type: { summary: "boolean" }, defaultValue: { summary: "true" } },
    },
    heldScale: {
      control: "object",
      description: "How much a hold grows the member, as [width, height] multiples of its layout size. "
        + "The default is Apple's held tab-bar lens; Apple's switch thumb grows [1.57, 1.6] and its slider knob [1.53, 1.55].",
      table: { type: { summary: "readonly [number, number]" }, defaultValue: { summary: "[1.214, 1.352]" } },
    },
    deliveryPath: {
      control: "inline-radio",
      options: ["auto", "backdrop-filter", "copy", "frost"],
      description: "Forces a delivery path, as on `GlassGroup`.",
      table: { type: { summary: '"auto" | "backdrop-filter" | "copy" | "frost"' }, defaultValue: { summary: '"auto"' } },
    },
    resolution: {
      control: "select",
      options: ["auto", 1, 0.67, 0.5, 0.25],
      description: "Share of device pixels the copy path filters at, against the clear budget.",
      table: { type: { summary: '"auto" | number' }, defaultValue: { summary: '"auto"' } },
    },
    asChild: {
      control: false,
      description: "Merge the loupe's group onto its single child element (a track); the track's child is then the member.",
      table: { type: { summary: "boolean" }, defaultValue: { summary: "false" } },
    },
    children: { control: false, table: { disable: true } },
  },
  render: args => (
    <GlassLoupe {...args}><div className="lg-knob" /></GlassLoupe>
  ),
} satisfies Meta<typeof GlassLoupe>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Held: the lifted loupe bends what lies under it. */
export const Held: Story = {};

/** A knob's hold grows it more than the tab-bar lens's default: Apple's slider knob grows 1.53 × 1.55. */
export const KnobScale: Story = { args: { heldScale: [1.53, 1.55] } };

/** At rest nothing shows; its maps and copies stay mounted and hidden, ready for the next hold. */
export const Rest: Story = { args: { held: false } };

/** Click the loupe to hold or release it, and watch the lift and the 200 ms exit. */
export const Toggle: Story = {
  parameters: { controls: { exclude: ["held"] } },
  render: function Render(args) {
    const [held, setHeld] = useState(true);
    return (
      <GlassLoupe {...args} held={held}>
        <button type="button" className="lg-knob" aria-pressed={held} aria-label={held ? "Release" : "Hold"}
          onClick={() => setHeld(!held)} />
      </GlassLoupe>
    );
  },
};

/**
 * A loupe held over a regular glass bar, as on a tab bar. On the copy path it carries a copy of the
 * bar beneath it, labels included. The host paints it above the bar by DOM order.
 */
export const OverGlassGroup: Story = {
  args: { bend: "fold" },
  render: args => (
    <div className="lg-stack">
      <GlassGroup>
        <Glass className="lg-tabs"><span>Home</span><span>Search</span><span>Library</span></Glass>
      </GlassGroup>
      <GlassLoupe {...args}><div className="lg-knob" /></GlassLoupe>
    </div>
  ),
};
