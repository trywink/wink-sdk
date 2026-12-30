// Pages with a strict Content-Security-Policy: Wink uses no style written in markup, no eval, and a Trusted Types
// policy of its own, which stays in here because it takes any text.
// The policy, once it was asked for; null when the page does not allow it.
let policy;
// Whether the page allows styles in markup.
let allowsInlineStyles;

export function trusted(html) {
  if (policy === undefined) policy = createPolicy();
  return policy ? policy.createHTML(html) : html;
}

function createPolicy() {
  try {
    return window.trustedTypes?.createPolicy("wink", { createHTML: text => text }) ?? null;
  } catch {
    return null;
  }
}

// Fills an element. A `style` in the markup would be dropped by the policy, so it is set from here.
export function drawIn(element, html) {
  element.innerHTML = trusted(html.replace(/ style="/g, ' data-css="'));
  for (const styled of element.querySelectorAll("[data-css]")) {
    styled.style.cssText = styled.getAttribute("data-css");
    styled.removeAttribute("data-css");
  }
}

export function sheetOf(css, Sheet = CSSStyleSheet) {
  const sheet = new Sheet();
  sheet.replaceSync(css);
  return sheet;
}

// Asked once, and only to show a capture, which brings the styles of its page.
export function inlineStyles() {
  if (allowsInlineStyles === undefined) {
    const style = document.createElement("style");
    const element = document.createElement("i");
    style.media = "not all";
    style.textContent = "i{}";
    document.documentElement.appendChild(style);
    element.setAttribute("style", "top:0");
    allowsInlineStyles = !!style.sheet && element.style.length > 0;
    style.remove();
  }
  return allowsInlineStyles;
}
