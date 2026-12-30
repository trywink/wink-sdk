// Where Wink was loaded from: its other files are beside it.

// With type="module" the browser does not say which script this is: the stack does.
export const SCRIPT = document.currentScript
  ? document.currentScript.src
  : (/https?:\/\/[^\s()]+?(?=:\d+:\d+)/.exec(new Error().stack) || [""])[0];
export const TAG = document.currentScript || [...document.scripts].find(script => script.src && script.src === SCRIPT);
