export const origin = "https://proscenium.isotopy.xyz";
export const repo = "https://github.com/SeungheonOh/proscenium";

export const sections = [
  {
    text: "Get started",
    items: [
      { text: "Overview", link: "/" },
      { text: "Installation", link: "/getting-started/installation" },
      { text: "Run Proscenium", link: "/getting-started/running" },
      { text: "Your first stage", link: "/getting-started/quickstart" },
      { text: "Troubleshooting", link: "/getting-started/troubleshooting" },
    ],
  },
  {
    text: "Guides",
    items: [
      { text: "Windows and cameras", link: "/guide/scene" },
      { text: "Layout", link: "/guide/layout" },
      { text: "Animation", link: "/guide/animation" },
      { text: "Shaders", link: "/guide/shaders" },
      { text: "Input and locking", link: "/guide/input" },
      { text: "Web and screen sharing", link: "/guide/web-and-remote" },
      { text: "Cards and apps", link: "/guide/generated-ui" },
      { text: "UI socket", link: "/guide/ui-protocol" },
      { text: "Architecture and tests", link: "/guide/architecture" },
    ],
  },
  {
    text: "SDK",
    items: [
      { text: "Components", link: "/sdk/components" },
      { text: "Hooks and actions", link: "/sdk/hooks-and-actions" },
      { text: "Motion, shaders, layouts", link: "/sdk/motion-shaders-layouts" },
      { text: "Packages", link: "/sdk/packages" },
    ],
  },
  {
    text: "Protocol v3",
    items: [
      { text: "Connection", link: "/protocol/overview" },
      { text: "Messages", link: "/protocol/messages" },
      { text: "Scene operations", link: "/protocol/scene-ops" },
    ],
  },
  {
    text: "Omarchy",
    items: [
      { text: "Desktop", link: "/omarchy/overview" },
      { text: "Shortcuts", link: "/omarchy/shortcuts" },
      { text: "Displays and remote", link: "/omarchy/displays-and-remote" },
      { text: "Voice", link: "/omarchy/voice" },
      { text: "Configuration", link: "/omarchy/configuration" },
    ],
  },
];

export const moved = {
  DESIGN: "guide/architecture",
  GUIDE: "guide/scene",
  MOTION: "guide/animation",
  SHADERS: "guide/shaders",
  GENUI: "guide/generated-ui",
  "GENUI-DESIGN": "guide/ui-protocol",
  PROTOCOL: "protocol/overview",
};

export interface SearchEntry {
  page: string;
  heading: string;
  url: string;
  markdown: string;
  text: string;
}
