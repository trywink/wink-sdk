// The development export alone permits an HTTP relay on a local network (docs/SEALED-FORMAT.md#the-address-that-is-signed).
import Wink from "./index.mjs";
Wink.loadSealed = () => import("./transport/development.mjs");
export { Wink };
export default Wink;
