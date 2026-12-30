// Wink for web pages (docs/PROTOCOL.md): captures, instructions and replies through Wink Cloud. The adapter or the
// script tag starts it. A six-digit code and an approval on the computer link this browser profile to a channel.
import { Wink } from "./api.js";

window.Wink = Wink;
