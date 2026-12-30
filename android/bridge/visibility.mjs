import { host } from "@wink/dom.js";

// The WebView cannot watch a gesture after it has given it to the app. A hidden mark would be impossible to restore.
export const hiddenNow = false;
export const putOnPage = () => document.body.appendChild(host);
export const setUpVisibility = () => {};
