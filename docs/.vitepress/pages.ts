export const origin = "https://proscenium.isotopy.xyz";
export const repo = "https://github.com/SeungheonOh/proscenium";

export const sections = [
  {
    text: "Get started",
    id: "getting-started",
    icon: "M3 3h17v14H3z M3 7h17 M7 11l2.5 2L7 15 M12 15h3",
    items: [
      { text: "Overview", link: "/getting-started/overview" },
      { text: "Installation", link: "/getting-started/installation" },
      { text: "Run Proscenium", link: "/getting-started/running" },
      { text: "Your first stage", link: "/getting-started/quickstart" },
      { text: "Troubleshooting", link: "/getting-started/troubleshooting" },
    ],
  },
  {
    text: "Guides",
    id: "guide",
    icon: "M3 4q5-1 9 2 4-3 9-2v15q-5-1-9 2-4-3-9-2z M12 6v15",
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
    id: "sdk",
    icon: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10",
    items: [
      { text: "Components", link: "/sdk/components" },
      { text: "Hooks and actions", link: "/sdk/hooks-and-actions" },
      { text: "Motion, shaders, layouts", link: "/sdk/motion-shaders-layouts" },
      { text: "Packages", link: "/sdk/packages" },
    ],
  },
  {
    text: "Protocol v3",
    id: "protocol",
    icon: "M3 8h17l-4-4 M21 16H4l4 4",
    items: [
      { text: "Connection", link: "/protocol/overview" },
      { text: "Messages", link: "/protocol/messages" },
      { text: "Scene operations", link: "/protocol/scene-ops" },
    ],
  },
  {
    text: "Omarchy",
    id: "omarchy",
    icon: "M2 4h20v13H2z M12 17v4 M7 21h10",
    items: [
      { text: "Desktop", link: "/omarchy/overview" },
      { text: "Shortcuts", link: "/omarchy/shortcuts" },
      { text: "Displays and remote", link: "/omarchy/displays-and-remote" },
      { text: "Voice", link: "/omarchy/voice" },
      { text: "Configuration", link: "/omarchy/configuration" },
    ],
  },
];

export const pages = sections.flatMap(group => group.items);

export function artwork(path: string) {
  return path === "/" ? "/images/frames.webp" : `/images${path}.webp`;
}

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
  chapter: string;
  summary?: string;
  page: string;
  heading: string;
  url: string;
  markdown: string;
  text: string;
}
