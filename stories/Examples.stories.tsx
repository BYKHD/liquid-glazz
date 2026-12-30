import type { ComponentType } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { GlassGroupProps, GlassLoupeProps } from "liquid-glazz";
import { TabBar } from "./examples/TabBar";
import tabBarCode from "./examples/TabBar.tsx?raw";
import tabBarCss from "./examples/TabBar.css?raw";
import { Buttons } from "./examples/Button";
import buttonCode from "./examples/Button.tsx?raw";
import buttonCss from "./examples/Button.css?raw";
import { PressButtons } from "./examples/PressButtons";
import pressButtonsCode from "./examples/PressButtons.tsx?raw";
import pressButtonsCss from "./examples/PressButtons.css?raw";
import { Slider } from "./examples/Slider";
import sliderCode from "./examples/Slider.tsx?raw";
import sliderCss from "./examples/Slider.css?raw";
import { Switch } from "./examples/Switch";
import switchCode from "./examples/Switch.tsx?raw";
import switchCss from "./examples/Switch.css?raw";

// Each example is a component in stories/examples/, built from the public API only.
// "Show code" prints that file as written; its stylesheet follows in the description.

type Args = Pick<GlassGroupProps, "deliveryPath" | "resolution">;

const meta = {
  title: "Examples",
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component: "Glass controls composed from `GlassGroup`, `Glass`, `GlassLoupe` and `GlassBackdrop`, the way an app would build them. "
          + "The component owns the gesture, position springs, snapping, keyboard and ARIA; liquid-glazz draws the glass, its merge, "
          + "and the loupe's lift, squash and colour split. Press **Show code** for the component's full source. "
          + "`deliveryPath` and `resolution` are passed to every glass in the example.",
      },
    },
  },
  args: { deliveryPath: "auto", resolution: "auto" },
  argTypes: {
    deliveryPath: {
      control: "inline-radio",
      options: ["auto", "backdrop-filter", "copy", "frost"],
      description: "Forces a delivery path on every group and loupe in the example.",
    },
    resolution: {
      control: "select",
      options: ["auto", 1, 0.67, 0.5],
      description: "Share of device pixels the copy path filters at.",
    },
  },
} satisfies Meta<Args>;

export default meta;
type Story = StoryObj<Args>;

function example(Component: ComponentType<Args>, file: string, code: string, css: string, about: string): Story {
  return {
    render: args => <Component {...args} />,
    parameters: {
      docs: {
        source: { code, language: "tsx" },
        description: { story: `${about}\n\n<details><summary><code>${file}.css</code>, imported by the component</summary>\n\n\`\`\`css\n${css}\`\`\`\n\n</details>` },
      },
    },
  };
}

type BendStory = StoryObj<Args & Pick<GlassLoupeProps, "bend">>;

// Adds a `bend` control (fold by default) to an example whose component takes it.
function bendStory(story: Story, description: string, bend: GlassLoupeProps["bend"] = "fold"): BendStory {
  return {
    ...(story as BendStory),
    args: { bend },
    argTypes: { bend: { control: "inline-radio", options: ["fold", "bevel"], description } },
  };
}

type TabBarStory = StoryObj<Args & Pick<GlassLoupeProps, "bend" | "foregroundBend" | "foregroundBlur"> & { activeColor?: string }>;
const tabBarStory = bendStory(example(TabBar, "TabBar", tabBarCode, tabBarCss,
  "Hold the bar to lift it and the lens; drag to move the lens across the tabs, and release to snap to the nearest one. "
  + "Tab and Enter select from the keyboard, with no loupe. `bend` compares the fold measured on Apple's held tab lens with a knob's inward bevel. "
  + "The selected-colour labels under the lens are the loupe's `foreground`, bent on their own by `foregroundBend` and softened toward the rim by `foregroundBlur`; "
  + "the bar's labels are cut away beneath the lens."),
  "The lens's bend while held.") as TabBarStory;

export const TabBarExample: TabBarStory = {
  name: "Tab bar",
  ...tabBarStory,
  args: { ...tabBarStory.args, foregroundBend: 0.2, foregroundBlur: 1.5, activeColor: "#0a7aff" },
  argTypes: {
    ...tabBarStory.argTypes,
    foregroundBend: {
      control: { type: "range", min: 0, max: 0.6, step: 0.02 },
      description: "How far the foreground labels' rim reads inward, in held heights. 0 leaves them unbent.",
    },
    foregroundBlur: {
      control: { type: "range", min: 0, max: 4, step: 0.25 },
      description: "The foreground labels' blur at the lens outline in points while held, fading out over the bent band. 0 keeps them sharp.",
    },
    activeColor: {
      control: "color",
      description: "The selected tab's icon and label colour, also used by the labels under the held lens.",
    },
  },
};

export const ButtonExample: Story = {
  name: "Button",
  ...example(Buttons, "Button", buttonCode, buttonCss,
    "Press a button: it grows by the same 15 px whatever its size, lights up under the finger, and swings past rest on release, as Apple's does. "
    + "Slide away while holding and it leans after you. The main action is `tint`ed glass. "
    + "A very quick tap only lights it. Space and Enter work as on any button; holding Space shows the press. With Reduce Motion a press only lights the button."),
};

export const PressButtonsExample: Story = {
  name: "Press buttons",
  ...example(PressButtons, "PressButtons", pressButtonsCode, pressButtonsCss,
    "Press a button: it grows on a CSS spring and bounces back on release, merging with its neighbours while it is large. "
    + "Releasing mid-grow restarts the bounce from rest."),
};

export const SliderExample: Story = {
  name: "Slider",
  ...example(Slider, "Slider", sliderCode, sliderCss,
    "Hold and drag the knob: it turns to clear glass while held. The arrow keys move it with no glass."),
};

export const SwitchExample: BendStory = {
  name: "Switch",
  ...bendStory(example(Switch, "Switch", switchCode, switchCss,
    "Press the thumb: it lifts and turns to clear glass over the track; release to toggle, or drag it along the track and release on either side. "
    + "Space toggles from the keyboard, with no loupe. "
    + "`bend` compares the fold, which shrinks the track as Apple's does, with a slider knob's inward bevel."),
    "The thumb's bend while held."),
};
