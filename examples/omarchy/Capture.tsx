/**
 * Capture (Print): pictures and recordings of the screen.
 */

import { Screen } from "proscenium";
import { RecordingEdge, TakenCard } from "./capture/TakenCard.js";
import { Chooser } from "./capture/Viewfinder.js";
import { useSurfaceIs } from "./session.js";
import { useCapture } from "./system/capture.js";

export { RecordingChip, recordingChipWidth } from "./capture/RecordingChip.js";
export {
  captureQr,
  captureText,
  pickColor,
  recordingDirectory,
  recordWithAudio,
  setRecordingAudio,
  shoot,
  snap,
  stopRecording,
  toggleCapture,
  useCapture,
  type RecordingAudio,
  type Snap,
} from "./system/capture.js";

export function Capture() {
  const mode = useSurfaceIs((surface) => (surface?.kind === "capture" ? surface.mode : null));
  const { recording, taken, bare, ending } = useCapture();
  const edged = recording?.area ?? ending;
  return (
    <>
      <Screen>{mode !== null && <Chooser key="chooser" mode={mode} />}</Screen>
      <Screen>
        {taken && <TakenCard key={taken.serial} taken={taken} hidden={bare} />}
        {edged && <RecordingEdge key="edge" area={edged} />}
      </Screen>
    </>
  );
}
