// Direct desktop interaction through a motion-controlled window.
// See cushions/README.md for phone and attached sensor setup.
import { Shortcut } from "proscenium";
import Cushions from "./cushions.js";
import { createRoom } from "./cushions/window.js";
import { AppGrid } from "./omarchy/AppGrid.js";
import { Launcher } from "./omarchy/Launcher.js";
import { overlayEscape } from "./omarchy/launcher/Overlay.js";
import { Session, useSession, useSurfaceIs } from "./omarchy/session.js";

function Apps() {
  const session = useSession();
  const open = useSurfaceIs(surface => surface !== null);
  return <>
    <Launcher appsOnly />
    <AppGrid />
    <Shortcut keys="Super+Space" onPress={() => session.toggle({ kind: "launcher", mode: "apps" })} />
    <Shortcut keys="Super+Alt+Space" onPress={() => session.toggle({ kind: "apps" })} />
    {open && <Shortcut keys="Escape" onPress={() => { if (!overlayEscape()) session.close(); }} />}
  </>;
}

export default function Room() {
  return <>
    <Cushions create={createRoom} />
    <Session><Apps /></Session>
  </>;
}
