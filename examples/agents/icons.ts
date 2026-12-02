import appIcon from "./icons/app.svg";
import appsIcon from "./icons/apps.svg";
import branchIcon from "./icons/branch.svg";
import checkIcon from "./icons/check.svg";
import chevDownIcon from "./icons/chev-down.svg";
import chevLeftIcon from "./icons/chev-left.svg";
import chevRightIcon from "./icons/chev-right.svg";
import chevUpIcon from "./icons/chev-up.svg";
import claudeIcon from "./icons/claude.svg";
import closeIcon from "./icons/close.svg";
import codeIcon from "./icons/code.svg";
import codexIcon from "./icons/codex.svg";
import commandIcon from "./icons/command.svg";
import antigravityIcon from "./icons/gemini.svg";
import gridIcon from "./icons/grid.svg";
import inboxIcon from "./icons/inbox.svg";
import menuIcon from "./icons/menu.svg";
import moonIcon from "./icons/moon.svg";
import opencodeIcon from "./icons/opencode.svg";
import paletteIcon from "./icons/palette.svg";
import plusIcon from "./icons/plus.svg";
import searchIcon from "./icons/search.svg";
import shellIcon from "./icons/shell.svg";
import slidersIcon from "./icons/sliders.svg";
import splitIcon from "./icons/split.svg";
import stopIcon from "./icons/stop.svg";
import sunIcon from "./icons/sun.svg";
import worktreeIcon from "./icons/worktree.svg";
import type { AgentKind } from "./personas.js";

export const icons = {
  app: appIcon,
  apps: appsIcon,
  branch: branchIcon,
  check: checkIcon,
  chevDown: chevDownIcon,
  chevLeft: chevLeftIcon,
  chevRight: chevRightIcon,
  chevUp: chevUpIcon,
  claude: claudeIcon,
  close: closeIcon,
  code: codeIcon,
  codex: codexIcon,
  command: commandIcon,
  antigravity: antigravityIcon,
  grid: gridIcon,
  inbox: inboxIcon,
  menu: menuIcon,
  moon: moonIcon,
  opencode: opencodeIcon,
  palette: paletteIcon,
  plus: plusIcon,
  search: searchIcon,
  shell: shellIcon,
  sliders: slidersIcon,
  split: splitIcon,
  stop: stopIcon,
  sun: sunIcon,
  worktree: worktreeIcon,
} as const;

export const PERSONA_ICONS: Record<AgentKind, string> = {
  claude: claudeIcon,
  codex: codexIcon,
  antigravity: antigravityIcon,
  opencode: opencodeIcon,
  shell: shellIcon,
  app: appIcon,
};
