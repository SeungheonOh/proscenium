/**
 * Omarchy on Stage: the Omarchy desktop (omarchy.org), with one workspace that
 * is an infinite canvas.
 *
 * The numbered workspaces are Omarchy: Hyprland's tiling with Omarchy's gaps,
 * borders, bar, menu, launcher, themes and keys, and a layout that converts
 * live between tiles and a scrolling strip. Super+S goes out to the canvas,
 * where Omarchy keeps its scratchpad: windows float wherever they are put, the
 * view pans and zooms over them, a drawn box gathers windows into a workspace,
 * and Super+P draws on the ground between them. Super+N brings the control
 * center in from the side, and Print takes pictures and recordings of the
 * screen. There is one surface over the desktop at a time and Escape closes it.
 *
 * The look is examples/omarchy/config.ts; save it while this runs and the
 * desktop follows. Super+K lists the keys. scripts/fetch-omarchy fetches the
 * wallpapers, the mark and the font Omarchy uses; without them the world runs
 * with the mark as its wallpaper and the system's font.
 */

import { Bar, BarTips } from "./omarchy/Bar.js";
import { CanvasWindows, SentToCanvas } from "./omarchy/Canvas.js";
import { Capture } from "./omarchy/Capture.js";
import { Clipboard } from "./omarchy/Clipboard.js";
import { Center } from "./omarchy/Center.js";
import { NightLight } from "./omarchy/NightLight.js";
import { Desk, DeskCamera, DeskRooms } from "./omarchy/Desk.js";
import { DevShots } from "./omarchy/Dev.js";
import { DisplayHotplugWatcher, DisplayQuickSetup, Displays } from "./omarchy/Displays.js";
import { AppGrid } from "./omarchy/AppGrid.js";
import { AppKeys } from "./omarchy/Apps.js";
import { DesktopDock } from "./omarchy/DesktopDock.js";
import { Dock } from "./omarchy/Dock.js";
import { Emojis } from "./omarchy/Emojis.js";
import { GroupSelection } from "./omarchy/Grouping.js";
import { Hotkeys } from "./omarchy/Hotkeys.js";
import { Idle } from "./omarchy/Idle.js";
import { Input } from "./omarchy/Input.js";
import { Keys } from "./omarchy/Keys.js";
import { Launcher } from "./omarchy/Launcher.js";
import { Guarded, Lock } from "./omarchy/Lock.js";
import { Menu } from "./omarchy/Menu.js";
import { Notifications } from "./omarchy/Notifications.js";
import { Osd } from "./omarchy/Osd.js";
import { PaperDesk, PaperGround, PaperTools } from "./omarchy/Paper.js";
import { Polkit } from "./omarchy/Polkit.js";
import { Popups } from "./omarchy/popups/Popups.js";
import { Session } from "./omarchy/session.js";
import { Share } from "./omarchy/Share.js";
import { SpeedTest } from "./omarchy/SpeedTest.js";
import { SwitchEffects } from "./omarchy/Transitions.js";
import { Voice } from "./omarchy/Voice.js";
import { WifiQr } from "./omarchy/WifiQr.js";

/** The remote view is Omarchy Remote in a browser, under Omarchy's mark. */
export { remoteIdentity } from "./omarchy/system/remote.js";

export default function Omarchy() {
  return (
    <Session>
      {/* A part of the shell that fails while locked takes only itself down, never the lock (Lock.tsx). */}
      <Guarded>
        <Desk>
          <PaperDesk>
            <DeskCamera />
            <PaperGround>
              <CanvasWindows />
            </PaperGround>
            <GroupSelection />
            <DeskRooms />
            <SwitchEffects />
            <Bar />
            <SentToCanvas />
            <Dock />
            <DesktopDock />
            <PaperTools />
            {/* Under the bar's panels and everything opened on purpose: the cards make way for them, sliding out from under. */}
            <Notifications />
            <Popups />
            <Center />
            <Menu />
            <Displays />
            <DisplayQuickSetup />
            <Launcher />
            <AppGrid />
            <Hotkeys />
            <Clipboard />
            <Emojis />
            <BarTips />
            <Capture />
            <WifiQr />
            <SpeedTest />
            <Voice />
            <Share />
            <Polkit />
            <Keys />
            <Input />
            <Idle />
            <AppKeys />
            <DevShots />
            <DisplayHotplugWatcher />
          </PaperDesk>
        </Desk>
      </Guarded>
      <Lock />
      {/* The OSD of the volume and brightness keys, which work under the lock, shows over it. */}
      <Guarded>
        <Osd />
      </Guarded>
      <NightLight />
    </Session>
  );
}
