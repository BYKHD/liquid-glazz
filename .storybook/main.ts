import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";

const src = (file: string) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));

const config: StorybookConfig = {
  stories: ["../stories/**/*.mdx", "../stories/**/*.stories.tsx"],
  addons: ["@storybook/addon-docs"],
  core: { disableTelemetry: true },
  framework: "@storybook/react-vite",
  // Props are documented by hand in each story's argTypes.
  typescript: { reactDocgen: false },
  // Stories import the package by its public name, served from source.
  viteFinal: config => ({
    ...config,
    resolve: {
      ...config.resolve,
      alias: [
        { find: /^liquid-glazz\/style\.css$/, replacement: src("style.css") },
        { find: /^liquid-glazz$/, replacement: src("index.tsx") },
        ...[config.resolve?.alias ?? []].flat(),
      ],
    },
  }),
};

export default config;
