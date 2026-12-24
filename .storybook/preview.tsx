import type { Preview } from "@storybook/react-vite";
import { GlassBackdrop } from "liquid-glazz";
import "liquid-glazz/style.css";
import "../stories/stage.css";
import { website, photo } from "./website";

// Full-page photos from Unsplash, the alternatives to the mock website.
const photos: Record<string, { title: string; id: string }> = {
  lake: { title: "Lake", id: "1476514525535-07fb3b4ae5f1" },
  coast: { title: "Coast", id: "1507525428034-b723cf961d3e" },
  desert: { title: "Desert", id: "1500530855697-b586d89ba3ee" },
  forest: { title: "Forest", id: "1441974231531-c6227db76b6e" },
  night: { title: "Night sky", id: "1519681393784-d120267933ba" },
};

// Every story sits over live page content marked with GlassBackdrop.
const preview: Preview = {
  parameters: {
    layout: "fullscreen",
    controls: { expanded: true, sort: "none" },
    // One iframe per story, so a story's glass copies only its own backdrop.
    docs: { story: { inline: false, height: "360px" } },
    options: { storySort: { order: ["Docs", ["Introduction", "Installation", "Usage"], "Glass", "Examples"] } },
  },
  globalTypes: {
    backdrop: {
      description: "Content behind the glass",
      toolbar: {
        title: "Backdrop",
        icon: "photo",
        items: [
          { value: "website", title: "Website" },
          ...Object.entries(photos).map(([value, { title }]) => ({ value, title })),
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { backdrop: "website" },
  decorators: [
    (Story, { globals }) => {
      // An unknown value (a choice saved before the options changed) shows the website.
      const chosen = photos[globals.backdrop as string];
      return <>
        <GlassBackdrop asChild>
          {chosen
            ? <main className="lg-backdrop lg-photo" style={{ backgroundImage: `url(${photo(chosen.id, 1800, 2600)})` }} />
            : <main className="lg-backdrop lg-website">{website}</main>}
        </GlassBackdrop>
        <div className="lg-overlay"><Story /></div>
      </>;
    },
  ],
};

export default preview;
