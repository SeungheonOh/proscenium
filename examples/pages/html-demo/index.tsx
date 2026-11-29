// The web side of examples/html.tsx: the same component, under React DOM.
import { webBaseCss } from "proscenium/page";
import Demo from "../../html/Demo.tsx";

export default function Page() {
  return (
    <div style={{ padding: 24 }}>
      <style>{webBaseCss}</style>
      <Demo />
    </div>
  );
}
