// @trywink/web as an ES module: wink.js sets window.Wink; this hands it over. Imported as a module
// there is no <script src> to find fonts/ beside: they are looked for beside this file.
import "./wink.js";

export const Wink = window.Wink;
if (Wink.fonts == null) Wink.fonts = new URL("./fonts/", import.meta.url).href;
export default Wink;
Wink.loadSealed = () => import("./transport/channel.mjs");
