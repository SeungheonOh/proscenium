// Proscenium Remote Web Access SDK & <proscenium-remote> Web Component.

export * from "./protocol.js";
export * from "./viewport.js";
export * from "./input.js";
export * from "./hud.js";
export * from "./connection-ui.js";
export * from "./ime.js";
export * from "./client.js";
export { ProsceniumRemoteElement, registerRemoteElement } from "./element.js";

import { registerRemoteElement } from "./element.js";

if (typeof window !== "undefined" && typeof customElements !== "undefined") {
  registerRemoteElement();
}
