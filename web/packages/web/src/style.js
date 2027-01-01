// The look: brand/SPECS.md (every measure, 1 px = 1 pt) and brand/tokens.css, both schemes.

// The one switch for the overlay's colours: "system" (its panels follow the system's scheme, as
// brand/tokens.css), or "light" / "dark" to force one. Both sets of tokens are in STYLE below.
export const SCHEME = "system";

export const STYLE = `
  /* Colours: brand/tokens.css, light and dark (the stage's class picks; SCHEME above). The thumbnails' grey lines are
     the skeleton of a text. Elevation (SPECS.md): light = 1 border + 0 12 32 16 % ink; dark = 0 16 40 40 % black. */
  /* From left to right in any page, as Wink's own languages are read (\`all\` leaves the direction out); what people
     write goes by its own letters. */
  :host{all:initial;direction:ltr!important}
  textarea,.bub,.tl .root p,.tl .stp span,.row .tx b,.answering blockquote,.askbox .what>*{unicode-bidi:plaintext}
  .stage{--wk-ink:#16161D;--wk-paper:#FFF6EF;--wk-accent:#FF3D8B;--wk-on-accent:#16161D;
    --wk-bg:#FFFFFF;--wk-surface:#F4F1EC;--wk-surface-2:#E6E0D7;--wk-border:#E4DFD7;--wk-text:#16161D;--wk-text-2:#5C5A57;
    --wk-icon-muted:#77736E;--wk-accent-text:#C81E63;--wk-accent-soft:#FFE0EC;--wk-on-accent-soft:#8A1046;--wk-success:#16A34A;
      --wk-warning:#D97706;--wk-danger:#DC2626;--wk-link-error:#992C46;
    --wk-selected-bg:#16161D;--wk-selected-fg:#FFF6EF;--wk-tooltip-bg:#16161D;--wk-tooltip-fg:#FFF6EF;
    --wk-mark-body:#16161D;--wk-mark-glyph:#FFF6EF;--wk-skeleton:#D9D3CA;
    --wk-edge:var(--wk-border);--wk-lift:0 12px 32px color-mix(in srgb,var(--wk-ink) 16%,transparent);color-scheme:light}
  .stage.dark{--wk-bg:#16161D;--wk-surface:#23232B;--wk-surface-2:#3A3A45;--wk-border:#34343F;--wk-text:#FFF6EF;--wk-text-2:#A7A3AE;
    --wk-icon-muted:#8F8B99;--wk-accent-text:#FF8FB8;--wk-accent-soft:#3A1A28;--wk-on-accent-soft:#FF8FB8;--wk-success:#4ADE80;
      --wk-warning:#FBBF24;--wk-danger:#F87171;--wk-link-error:#DB7890;
    --wk-selected-bg:#FFF6EF;--wk-selected-fg:#16161D;--wk-tooltip-bg:#FFF6EF;--wk-tooltip-fg:#16161D;
    --wk-mark-body:#FFF6EF;--wk-mark-glyph:#16161D;--wk-skeleton:#5A5766;
    --wk-edge:transparent;--wk-lift:0 16px 40px color-mix(in srgb,black 40%,transparent);color-scheme:dark}
  /* Type (SPECS.md): Inter and Space Grotesk, the overlay's own (loaded into the page under names only it uses), in the
     size the reader has chosen (--wk-size, set by letters()). */
  .stage{--wk-size:1;--wk-sans:"Wink Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    --wk-display:"Wink Space Grotesk","Wink Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    --wk-t-title:700 calc(20px*var(--wk-size))/calc(26px*var(--wk-size)) var(--wk-display);
      --wk-t-body:400 calc(16px*var(--wk-size))/calc(24px*var(--wk-size)) var(--wk-sans);
      --wk-t-item:500 calc(15px*var(--wk-size))/calc(20px*var(--wk-size)) var(--wk-sans);
    --wk-t-button:600 calc(15px*var(--wk-size))/calc(20px*var(--wk-size)) var(--wk-sans);
      --wk-t-button-sm:600 calc(14px*var(--wk-size))/calc(20px*var(--wk-size)) var(--wk-sans);
      --wk-t-tab:600 calc(14px*var(--wk-size))/calc(20px*var(--wk-size)) var(--wk-sans);
    --wk-t-tab-off:500 calc(14px*var(--wk-size))/calc(20px*var(--wk-size)) var(--wk-sans);
      --wk-t-caption:400 calc(13px*var(--wk-size))/calc(18px*var(--wk-size)) var(--wk-sans);
      --wk-t-message:400 calc(14px*var(--wk-size))/calc(20px*var(--wk-size)) var(--wk-sans);   /* what was said in a conversation */
      --wk-t-step:400 calc(12px*var(--wk-size))/calc(16px*var(--wk-size)) var(--wk-sans);   /* what the agent is doing */
      --wk-t-tooltip:500 calc(13px*var(--wk-size))/calc(18px*var(--wk-size)) var(--wk-sans);
    --wk-t-overline:600 calc(12px*var(--wk-size))/calc(16px*var(--wk-size)) var(--wk-sans);
      --wk-t-badge:600 calc(11px*var(--wk-size))/calc(14px*var(--wk-size)) var(--wk-sans);
    --wk-top:max(16px,min(8vh,72px));--wk-under:0px;   /* what the on-screen keyboard hides of the page's foot, set by layout() */
    position:fixed;inset:0;pointer-events:none;z-index:2147483646;color:var(--wk-text);font:var(--wk-t-body);
    -webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;-webkit-text-size-adjust:100%;text-size-adjust:100%}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;padding:0;margin:0;-webkit-appearance:none;appearance:none}
  button:focus-visible,.row b:focus-visible{outline:2px solid var(--wk-accent);outline-offset:2px}
  [role=dialog]:focus{outline:none}
  button:disabled{cursor:default}
  [hidden]{display:none!important}
  svg{display:block;flex:none;overflow:visible}
  .grow{flex:1 1 0;min-width:0}
  canvas.ink{position:fixed;top:0;left:0;pointer-events:none;touch-action:none}
  canvas.ink.on{pointer-events:auto;cursor:crosshair}
  .safe{position:fixed;inset:0;visibility:hidden;pointer-events:none;font:medium sans-serif;
    padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
  /* Panels, the capsule, notes and menus: lifted; in light mode a 1 px border drawn over the content's edge. */
  .lift{box-shadow:var(--wk-lift)}
  .lift::after{content:"";position:absolute;inset:0;border-radius:inherit;border:1px solid var(--wk-edge);pointer-events:none}
  /* Hit areas of at least 44 round the 36 ones and the links, without changing the drawing. */
  .x::before,.go::before,.outline::before,.link::before,.seg button::before{content:"";position:absolute;inset:-4px}
  .link::before{inset:-12px -10px}

  /* The mark (64) and, open, the capsule growing from its place: the dock is the mark's centre. Opening and closing:
     180 ms easing out, transform and opacity only, all about that centre — the mark shrinks to «Close»'s size (64 to 56)
     and fades as «Close» and the capsule grow (0.9 to 1) and fade in; nothing moves. With reduced motion they only cross-fade.
     While a stroke is drawn it all fades. */
  .dock{position:fixed;width:0;height:0;transition:opacity .1s ease-out}
  .dock.settle{transition:left .22s cubic-bezier(.2,.8,.2,1),top .22s cubic-bezier(.2,.8,.2,1),opacity .1s ease-out}
  .dock.inking{opacity:0}
  /* Dragged, the overlay is a ghost (30 %): the mark or the bar, and a panel on it. */
  .dock.dragging{opacity:.3}
  .stage.ghost .card.shown,.stage.ghost .sheet.shown{opacity:.3;transition:opacity .1s ease-out}
  .mark{position:absolute;left:-32px;top:-32px;width:64px;height:64px;pointer-events:auto;touch-action:none}
  .bar,.pill{touch-action:none}   /* dragged from any point */
  .mark>.face{position:absolute;left:0;top:0;width:64px;height:64px;transition:opacity .18s ease-out,transform .18s ease-out}
  .mark>.face svg{width:100%;height:100%}
  .mark>.face.mk{filter:drop-shadow(0 8px 16px color-mix(in srgb,var(--wk-ink) 30%,transparent))}
  .mark>.face.cl{left:4px;top:4px;width:56px;height:56px;opacity:0;transform:scale(.9)}
  .dock.open .mark>.face.mk{opacity:0;transform:scale(.875)}
  /* The pointed corner: top left on the right half, top right on the left half (the mark's and «Close»'s). Changing
     side, the new corner fades in, then the old one out (90 ms each): the body is never see-through. */
  .mark .cn{transition:opacity .09s ease-out}
  .mark .cn.l{opacity:0;transition-delay:.09s}
  .dock.left .mark .cn.l{opacity:1;transition-delay:0s}
  .dock.left .mark .cn.r{opacity:0;transition-delay:.09s}
  .dock.open .mark>.face.cl{opacity:1;transform:none}
  .badge{position:absolute;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--wk-accent);
    color:var(--wk-on-accent);
    font:var(--wk-t-badge);line-height:calc(20px*var(--wk-size));text-align:center;font-variant-numeric:tabular-nums;pointer-events:none;
    transform:translate(-50%,-50%);box-shadow:0 0 0 2px var(--wk-bg)}
  /* The mark's badge on its outer top corner (on the left half, the left one). */
  .mark .badge{left:58px;top:6px;transition:opacity .18s ease-out}
  .mark .badge.needs-link{background:#DC2626;color:white;font-size:calc(14px*var(--wk-size));font-weight:700}
  .dock.left .mark .badge{left:6px}
  .dock.open .mark .badge{opacity:0}
  .btn .badge{left:37px;top:11px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;line-height:calc(18px*var(--wk-size))}
  .bar{position:absolute;left:-36px;bottom:-36px;width:72px;padding:8px;border-radius:36px;background:var(--wk-bg);
    display:flex;flex-direction:column;align-items:center;pointer-events:none;visibility:hidden;opacity:0;
    transform:scale(.9);transform-origin:50% calc(100% - 36px);
    transition:opacity .18s ease-out,transform .18s ease-out,visibility 0s linear .18s}
  .dock.mini .bar,.dock.open .bar{pointer-events:auto;visibility:visible;opacity:1;transform:none;
    transition:opacity .18s ease-out,transform .18s ease-out}
  .dock.down .bar{bottom:auto;top:-36px;flex-direction:column-reverse;transform-origin:50% 36px}
  .bar .group{width:56px;padding:4px;border-radius:28px;background:var(--wk-surface);display:flex;flex-direction:column;gap:4px;flex:none}
  .bar>.g2,.bar>.chat,.bar>.queue{margin-top:8px}.bar>.slot{margin-top:12px}
  .dock.down .bar>.slot{margin-top:0}.dock.down .bar>.queue{margin-top:12px}.dock.down .bar>.g1{margin-top:8px}
  /* A low window: closer together, as on the phone; lower still, lying down beside the mark, as wide as fits. */
  .dock.compact .btn{height:44px}.dock.compact .btn>.face{width:44px;height:44px}
  .dock.compact .bar .group{gap:0;padding:2px 4px}
  .dock.compact .bar>.g2,.dock.compact .bar>.chat,.dock.compact .bar>.queue,.dock.compact .bar>.slot,.dock.compact.down .bar>.g1{
    margin-top:2px}
  .dock.compact.down .bar>.slot{margin-top:0}
  .dock.flat .bar{flex-direction:row;direction:ltr;gap:6px;height:72px;width:var(--flat);left:auto;right:-36px;
    transform-origin:calc(100% - 36px) 50%}
  .dock.flat.left .bar{flex-direction:row-reverse;right:auto;left:-36px;transform-origin:36px 50%}
  .dock.flat .bar>*{margin:0!important}
  .dock.flat .bar .group{flex:2 1 0;flex-direction:row;align-items:center;width:auto;min-width:0;height:56px;padding:4px}
  .dock.flat .bar .btn{flex:1 1 0;min-width:0}
  .dock.flat .btn>.face{width:min(48px,100%);height:auto;aspect-ratio:1}
  @media (max-width:439px){.dock.flat .bar{gap:2px}.dock.flat .bar .group{padding:4px 2px}}
  .dock.flat .tip:not(.rec){display:none}
  .dock.flat .bar .tip.rec{right:auto;left:50%;top:auto;bottom:calc(100% + 16px);transform:translateX(-50%)}
  .dock.flat.under .bar .tip.rec{bottom:auto;top:calc(100% + 16px)}
  .dock.mini .bar>:not(.g2):not(.slot),.dock.mini .tip{display:none}
  .dock.mini .bar>.g2{margin:0}
  .dock.mini .bar>.slot{margin:8px 0 0}
  .dock.mini.down .bar>.slot{margin:0 0 8px}
  .dock.writing.compact:not(.flat) .bar .g2{padding:6px 4px;gap:4px}
  .dock.writing.flat .bar{gap:8px}
  .dock.writing.flat .bar .g2{padding:4px;gap:4px}
  .dock.writing.flat .bar .btn{height:48px}
  .slot{width:56px;height:56px;flex:none}
  .btn{position:relative;width:48px;height:48px;display:grid;place-items:center;color:var(--wk-text);flex:none}
  .btn>.face{width:48px;height:48px;border-radius:50%;display:grid;place-items:center;transition:background .15s,color .15s,transform .1s}
  .btn:not(:disabled):hover>.face{background:color-mix(in srgb,var(--wk-text) 8%,transparent)}
  .btn:not(:disabled):active>.face{transform:scale(.94)}
  .btn:disabled{color:var(--wk-icon-muted)}
  .btn.rec>.face,.btn.rec:hover>.face{background:var(--wk-accent);color:var(--wk-on-accent)}
  .btn.on>.face,.btn.on:hover>.face{background:var(--wk-selected-bg);color:var(--wk-selected-fg)}
  /* Tooltips: 12 from the capsule (a button's edge is 12 inside it; the close's, 8), from the mark 12. */
  .tip{position:absolute;right:calc(100% + 24px);top:50%;transform:translateY(-50%);height:30px;padding:0 10px;border-radius:8px;
    background:var(--wk-tooltip-bg);color:var(--wk-tooltip-fg);font:var(--wk-t-tooltip);white-space:nowrap;pointer-events:none;
    display:flex;align-items:center;gap:6px}
  /* «Close», 12 from the capsule (48 from the mark's centre); it fades as the capsule does. */
  .mark .tip{right:calc(100% + 16px);transition:opacity .18s ease-out}
  .dock.left .tip{right:auto;left:calc(100% + 24px)}.dock.left .mark .tip{left:calc(100% + 16px)}
  .bar .tip{animation:wk-in .18s ease-out;transition:opacity .18s ease-out}
  .connections,.enrol{pointer-events:auto;color:var(--wk-text);background:var(--wk-bg);border:0;border-radius:22px;margin:auto;
    --wk-dialog-width:min(380px,100vw - 32px);--wk-dialog-pad:20px;padding:var(--wk-dialog-pad);width:var(--wk-dialog-width);
    max-height:calc(100dvh - 32px);overflow:auto;font-size:calc(16px*var(--wk-size));
      overscroll-behavior:contain}
  /* On a phone, 16 from each side like the other panels, and 16 inside. A dialog brings its own max-width, narrower than that. */
  @media (max-width:479px){.connections{--wk-dialog-width:calc(100vw - 32px);max-width:none;--wk-dialog-pad:16px}}
  .crop-picker header{display:flex;align-items:center;gap:8px}
  .crop-picker .primary{padding:10px 16px;margin:auto}
  .connections::backdrop,.enrol::backdrop{background:#0006}
  .connections header,.connections .status-row{display:flex;gap:8px;align-items:center;min-height:44px}
  .connections header{justify-content:space-between;font-size:calc(19px*var(--wk-size))}
  /* Mirror the close button and any space a classic scrollbar actually took from the header. */
  .connections>header::before{content:"";flex:0 0 calc(36px + var(--wk-dialog-width) - 2*var(--wk-dialog-pad) - 100%)}
  .connections>header .sheetTitle{flex:1;min-width:0;text-align:center;overflow-wrap:anywhere}
  .connections section{background:var(--wk-surface);border-radius:16px;padding:4px 12px;margin:10px 0}
  .connections .network>.status-row+.status-row,.connections .names,.connections .names[hidden]+.device,
  .connections .signals:not([hidden])+.probe,.connections .echo{
    border-top:1px solid color-mix(in srgb,var(--wk-text) 13%,transparent)}
  @media(min-resolution:2dppx){
    .connections .network>.status-row+.status-row,.connections .names,.connections .names[hidden]+.device,
    .connections .signals:not([hidden])+.probe,.connections .echo{border-top-width:.5px}}
  .connections .group button.copyID{width:44px;flex:none;justify-content:center;margin-inline:-10px;color:var(--wk-accent-text)}
  .connections .device code{flex-basis:100%;padding-bottom:8px;min-width:0}
  .connections .usageHeading{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;margin:2px 12px 0}
  .connections .usageHeading h3{margin:0;font-size:calc(16px*var(--wk-size));font-weight:600}
  .connections .usageHeading a{display:flex;align-items:center;min-height:44px;font-size:calc(15px*var(--wk-size));
    color:var(--wk-accent-text);font-weight:500;text-decoration:none}
  .connections .usageHeading a:hover{text-decoration:underline}
  .connections .usage{--plan-blue:#3298f6;padding:18px;border:1px solid color-mix(in srgb,var(--wk-text) 11%,transparent);
    border-radius:26px;margin:0 0 8px}
  .usage .balance{display:flex;align-items:baseline;justify-content:space-between;gap:3px 8px;flex-wrap:wrap;
    font-size:calc(16px*var(--wk-size))}
  .connections .usage .balance small{margin-inline-start:auto;font-size:calc(15px*var(--wk-size));font-weight:600;
    font-variant-numeric:tabular-nums}
  .usage progress{display:block;width:100%;height:8px;appearance:none;border:0;border-radius:8px;overflow:hidden;
    background:color-mix(in srgb,var(--plan-blue) 17%,transparent);margin:10px 0 16px}
  .usage progress::-webkit-progress-bar{background:transparent}
  .usage progress::-webkit-progress-value{background:var(--plan-blue);border-radius:8px}
  .usage progress::-moz-progress-bar{background:var(--plan-blue);border-radius:8px}
  .usage progress:last-of-type{margin-bottom:12px}
  .connections .usageNote{margin:0 12px 16px}
  .connections .checks{margin-bottom:0}
  .connections small,.connections output{display:block;font-size:calc(13px*var(--wk-size));color:var(--wk-text-2);line-height:1.35;
    overflow-wrap:anywhere}
  .connections .status-row span{overflow-wrap:anywhere}
  .connections .status-row small{margin-left:auto;max-width:56%;text-align:right}
  .connections i{flex:none;width:9px;height:9px;border-radius:50%}
  .pairAction.broken-link small::before{content:"⛓️‍💥 ";content:"⛓️‍💥 " / ""}
  .pairAction.broken-link i{display:none}
  .connections i.spin{width:18px;height:18px}
  .connections button{min-height:44px;min-width:44px;color:var(--wk-accent-text)}
  .connections button:disabled{color:var(--wk-icon-muted)}
  .connections output:not(:empty){padding:0 6px 6px}
  .connections button.x{min-width:36px;min-height:36px;color:var(--wk-text)}
  .connections [hidden]{display:none!important}
  .connections h3{display:flex;justify-content:space-between;align-items:baseline;color:var(--wk-text-2);
    font-size:calc(14px*var(--wk-size));margin:12px 12px 0}
  .connections time{font-weight:400;font-variant-numeric:tabular-nums}
  .connections .group button{display:flex;align-items:center;width:100%;min-height:44px;text-align:left;cursor:pointer}
  .connections .device:not([hidden]),.connections .echo button{display:flex;align-items:center;justify-content:space-between;
    flex-wrap:wrap;gap:4px 10px;min-height:44px}
  .connections .names .namePair{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 8px;min-height:44px}
  .connections .namePair bdi{overflow-wrap:anywhere;min-width:0;text-align:end;flex:1 1 11ch}
  .connections .names .namePair{padding-block:6px}
  .connections .deviceAlias span{color:var(--wk-text)}
  .connections .deviceAlias b{display:flex;align-items:center;gap:8px;flex:1 1 11ch;min-width:0;font-weight:inherit}
  .connections .deviceAlias svg{flex:none}
  .connections .namePair:not(button) bdi{color:var(--wk-text-2)}
  .connections .nameEditor input{width:100%;min-width:0;padding:10px 12px;border:1px solid var(--wk-accent-text);border-radius:12px;
    background:var(--wk-bg);color:var(--wk-text);font:inherit}
  .connections .nameEditor small,.connections .nameError{display:block;color:var(--wk-text-2);margin:8px 0;overflow-wrap:anywhere}
  .connections .nameEditor div{display:flex;justify-content:flex-end;gap:18px}
  .connections .nameEditor div button{width:auto}
  .connections .device code{font-size:calc(13px*var(--wk-size));color:var(--wk-text-2);overflow-wrap:anywhere;user-select:all;
    -webkit-user-select:all}
  .connections .echo .confirmed{font-variant-numeric:tabular-nums}
  .connections .network .pairAction{width:100%;color:inherit;text-align:left;cursor:pointer}
  .connections .pairAction:disabled{opacity:1;cursor:default}
  .pairAction:enabled::after{content:"";width:6px;height:6px;flex:none;border:solid var(--wk-icon-muted);border-width:2px 2px 0 0;
    transform:rotate(45deg)}
  .enrol:not([open]){display:none}
  #pairHint[hidden]~.replaces{display:none}
  .enrol .match{container-type:inline-size;outline:none;display:flex;flex-direction:column;gap:12px;text-align:center}
  /* Fit the number to the actual space left after dialog padding and scrollbars. */
  .enrol .match b{direction:ltr;unicode-bidi:isolate;
    font:600 min(clamp(24px,9vw,34px)*var(--wk-size),100cqi/6.9) ui-monospace,monospace;
    font-variant-numeric:tabular-nums;white-space:nowrap}
  .enrol .match small{color:var(--wk-text-2)}
  .enrol .approval{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}
  .enrol .answers{display:flex;flex-wrap:wrap;gap:8px}
  .enrol .answers button{flex:1 1 9ch;min-height:44px;padding:8px 14px;border-radius:12px;background:var(--wk-surface);
    color:var(--wk-text);cursor:pointer}
  .enrol .answers .agree{background:var(--wk-accent);color:var(--wk-on-accent)}
  .enrol .answers .agree:disabled{background:color-mix(in srgb,var(--wk-accent) 45%,transparent);color:var(--wk-text);cursor:default}
  @media(forced-colors:active){.enrol .answers button{border:1px solid ButtonBorder}}
  .enrol .pairResult:not(:empty){padding:12px 0 0;color:inherit}
  .connections .digits{direction:ltr;position:relative;display:grid;
    grid-template-columns:repeat(3,minmax(0,1fr)) 10px repeat(3,minmax(0,1fr));gap:5px;margin:12px auto;width:100%;max-width:330px}
  .digits span{display:grid;place-items:center;height:clamp(38px,11vw,49px);color:var(--wk-text);background:var(--wk-surface);
    border:1px solid var(--wk-text-2);border-color:color-mix(in srgb,var(--wk-text-2) 76%,var(--wk-surface));border-radius:10px;
    font:600 calc(23px*var(--wk-size)) ui-monospace,monospace}
  .connections .digits::before{content:"•";grid-area:1/4;place-self:center;color:var(--wk-text-2);pointer-events:none}
  .digits span:nth-of-type(4){grid-column:5}
  .digits:focus-within span.next{border-color:var(--wk-accent);box-shadow:0 0 0 1px var(--wk-accent)}
  .connections .digits input{direction:ltr;position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:calc(18px*var(--wk-size));
    cursor:text}
  .tip.rec{background:var(--wk-accent);color:var(--wk-on-accent);font-variant-numeric:tabular-nums}
  .tip.rec::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}
  .dock.saving .tip.rec::before{display:none}
  /* «● Recording 0:12» is a button that stops it: in the open bar, by its record button; folded, beside
     the mark, 12 from it (44 from its centre), towards the side with room; 44 high to touch. */
  .bar .tip.rec{pointer-events:auto;cursor:pointer}
  .dock .tip.pill{top:0;right:44px;pointer-events:auto;cursor:pointer;transition:opacity .18s ease-out}
  .dock.left .tip.pill{right:auto;left:44px}
  .tip.pill::after{content:"";position:absolute;inset:-7px -4px}
  .mark .tip.off,.dock .tip.pill.off{opacity:0;visibility:hidden;pointer-events:none;
    transition:opacity .18s ease-out,visibility 0s linear .18s}
  /* While the mark (or the open bar, by it) is dragged its labels fade away, back on the side with room when let go. */
  .dock.dragging .tip{opacity:0!important;pointer-events:none!important;transition:opacity .1s ease-out!important}
  .dock.focus .btn:not(.rec):not(.on) .tip{display:none}
  .dock.away .mark,.dock.away .bar,.dock.away .pill{display:none}
  /* A panel over everything: the time and the way to stop go over it, 8 from it. */
  .tip.overpill{position:fixed;left:50%;right:auto;transform:translateX(-50%);pointer-events:auto;cursor:pointer}
  .tip.overpill[hidden]{display:none}
  .tip.overpill::after{content:"";position:absolute;inset:-7px -4px}
  /* A panel on the bar: the bar's labels and «Close»'s go (they would be under it). */
  .dock.panel .bar .tip,.dock.panel .mark .tip{opacity:0!important;pointer-events:none!important;transition:opacity .08s ease-out!important}

  /* Panels: «New instruction», the reply, the queue. 440 wide (16 from each side on a phone), radius 22, padding 20, gap 16. */
  .card,.sheet{position:fixed;left:0;top:0;width:440px;padding:20px;border-radius:22px;background:var(--wk-bg);color:var(--wk-text);
    display:flex;flex-direction:column;gap:16px;pointer-events:none;visibility:hidden;opacity:0;transform:scale(.9);
    transition:opacity .18s ease-out,transform .18s ease-out,visibility 0s linear .18s}
  /* Placed by placePanels(): beside the open bar at its button, growing out of it (the origin there), or centred from the top. */
  .card.shown,.sheet.shown{pointer-events:auto;visibility:visible;opacity:1;transform:none;
    transition:opacity .18s ease-out,transform .18s ease-out}
  /* When the dock returns, the departing Inbox must already be gone. */
  .dock:not(.away) ~ .sheet:not(.shown){transition:none}
  .head{display:flex;align-items:center;gap:8px;height:36px;flex:none}
  .head .hic{color:var(--wk-accent);display:grid;flex:none}
  .head h2{margin:0;flex:0 1 auto;min-width:0;font:var(--wk-t-title);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sheet,.card{container-type:inline-size}
  .sheet{gap:0;--inbox-top:96px}
  .inbox-head{position:relative;z-index:1;display:flex;flex-direction:column;gap:8px;padding-bottom:8px;flex:none;background:var(--wk-bg)}
  .sheet .list{margin-top:calc(-1 * var(--inbox-top));padding-top:var(--inbox-top);scroll-padding-top:var(--inbox-top)}
  .sheet .head{flex-wrap:nowrap}
  /* The cloud and what is left of the week beside it, in a chip as the computer's. */
  .presence .cloud{display:flex;align-items:center;gap:3px;flex:none}
  .presence .cloud:has(.queueQuota:not(:empty)){background:var(--wk-surface);border-radius:12px;padding-block:4px;padding-inline:5px 7px}
  .queueQuota{font:600 calc(12px*var(--wk-size))/1 system-ui;color:var(--wk-text);white-space:nowrap;font-variant-numeric:tabular-nums}
  .queueQuota.low{color:color-mix(in srgb,var(--wk-warning) 72%,var(--wk-text))}
  .queueQuota:empty{display:none}
  .sheet .presence>.linkage{width:13px}
  .sheet .presence>.linkage svg{width:13px}
  @container (max-width:355px){.sheet .head .hic{display:none}.sheet .head h2{font-size:calc(17px*var(--wk-size))}}
  @container (max-width:310px){.sheet .presence{gap:3px;--flow:2px}.sheet .presence svg{width:18px}
    .sheet .presence>.linkage,.sheet .presence>.linkage svg{width:9px}}
  @container (max-width:285px){.sheet .head{gap:4px}.sheet .head h2{font-size:calc(14px*var(--wk-size))}
    .sheet .presence svg{width:16px}.queueQuota{font-size:calc(11px*var(--wk-size))}
    .presence .cloud:has(.queueQuota:not(:empty)){padding-inline:3px 5px}}
  /* Leave room for wider system fonts without shrinking the title or its controls. */
  @container (max-width:260px){.sheet .head,.sheet .presence{gap:2px}.sheet .presence .host-pair{padding-inline:2px}}
  @container (max-width:calc(168px + 3.25em)){.sheet .head{margin-inline:-10px}}
  /* Keep the computer–agent link when the close button, icons, title and full quota fit. */
  @container (max-width:calc(172px + 4.7em)){.sheet .host-pair .linkage{display:none}
    .presence .cloud:has(.queueQuota:not(:empty)){padding-inline:1px 3px}}
  .x{position:relative;width:36px;height:36px;border-radius:50%;background:var(--wk-surface);color:var(--wk-text);display:grid;
    place-items:center;flex:none;margin-left:auto}
  .block{display:flex;flex-direction:column;gap:8px;min-height:0}
  .ask{font:var(--wk-t-caption);color:var(--wk-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .answering blockquote{margin:0;padding:0 0 0 10px;border-left:2px solid var(--wk-accent);color:var(--wk-text);font:var(--wk-t-caption);
    display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-line}
  textarea{display:block;width:100%;resize:none;margin:0;border:1px solid var(--wk-border);
    border-radius:14px;background:var(--wk-surface);color:var(--wk-text);font:var(--wk-t-body);padding:13px;outline:none;
      caret-color:var(--wk-accent);
    transition:border-color .15s}
  .compose{overflow:auto;overscroll-behavior:contain}
  .compose .block{flex:none}
  .draft-field{position:relative}
  .compose.compact{gap:2px;padding:6px}
  .compose.compact .ask.what{display:none}
  .compose.compact .draft-field textarea{padding-right:44px;height:40px}
  .compose.compact .draft-field .remaining{top:3px;right:6px}
  .draft-field textarea{line-height:calc(20px*var(--wk-size));padding:8px 50px 8px 8px;height:118px;overflow-y:auto;border-radius:8px}
  /* Inter's line height is 1.21 em. Reserve five lines together, with the border inside the 8 px inset. */
  .compose.phone:not(.compact) .draft-field textarea{line-height:1.21;padding:7px 49px 7px 7px;
    height:calc(16px + round(up,5lh,1px))}
  @media(forced-colors:active){.draft-field textarea:focus-visible{outline:2px solid Highlight}}
  .draft-field .remaining{position:absolute;top:6px;right:10px;pointer-events:none}
  .remaining{display:grid;place-items:center;flex:none;width:34px;height:34px;color:var(--wk-accent);
    font:600 calc(11px*var(--wk-size))/1 var(--wk-sans);font-variant-numeric:tabular-nums}
  .remaining>*{grid-area:1/1}
  .remaining svg{width:22px;height:22px;transform:rotate(-90deg);fill:none;stroke-width:2}
  .remaining span{white-space:nowrap;direction:ltr;line-height:1;font-size:var(--balance-size,11px)}
  .remaining .track{stroke:var(--wk-border)}
  .remaining .arc{stroke:currentColor}
  .remaining.near{color:var(--wk-warning)}
  .remaining.near svg{width:28px;height:28px}
  .remaining.near span{color:color-mix(in srgb,var(--wk-warning) 72%,var(--wk-text))}
  .remaining.full svg{width:34px;height:34px}
  .remaining.full,.remaining.full span{color:var(--wk-danger)}
  textarea::placeholder{color:var(--wk-icon-muted)}
  textarea:focus{border-color:var(--wk-accent)}
  .foot{display:flex;align-items:center;gap:8px;min-height:44px;flex:none}
  .foot .outline{margin-inline-end:4px}
  .round{position:relative;width:44px;height:44px;border-radius:50%;background:var(--wk-surface);color:var(--wk-text);display:grid;
    place-items:center;flex:none}
  .plain{height:44px;padding:0 16px;border-radius:22px;font:var(--wk-t-button);color:var(--wk-text);white-space:nowrap;display:flex;
    align-items:center;gap:8px;flex:none}
  .primary{height:44px;padding:0 18px 0 14px;border-radius:22px;background:var(--wk-accent);color:var(--wk-on-accent);
    font:var(--wk-t-button);
    display:flex;align-items:center;gap:8px;white-space:nowrap;min-width:0;flex:0 1 auto}
  .primary span{overflow:hidden;text-overflow:ellipsis}
  .primary:disabled{background:var(--wk-surface-2);color:var(--wk-text-2)}
  /* As high as the button beside it; 44 to the touch. */
  .foot .primary{position:relative;height:36px;padding:0 14px 0 10px;gap:6px;font:var(--wk-t-button-sm)}
  .foot .primary::before{content:"";position:absolute;inset:-4px}
  /* The voice note, big: in the field's place and size, «Voice note» above, the waveform and the time
     in pink; the foot only «Send» (stopping sends). */
  .vrow{display:flex;align-items:center;gap:8px;height:104px;padding:0 16px 0 18px;border:1px solid var(--wk-accent);border-radius:14px;
    background:var(--wk-surface)}
  .wave{flex:1 1 auto;width:0;min-width:0;height:64px}
  .voice-clock{display:grid;justify-items:center;gap:2px;flex:none}
  .maximum{font:var(--wk-t-caption);color:var(--wk-text-2);white-space:nowrap;font-variant-numeric:tabular-nums}
  .time{font:700 calc(28px*var(--wk-size))/calc(34px*var(--wk-size)) var(--wk-display);color:var(--wk-accent-text);
    font-variant-numeric:tabular-nums;flex:none}
  /* The reply: ‹ back to the queue, and ‹ 3/7 › through the replies (keys ← →, a swipe), sliding. */
  .replycard,.replycard .talk{touch-action:pan-y}
  .scrim{position:fixed;inset:0;pointer-events:auto;background:transparent}
  .replycard .head .back{margin-left:0}
  .replycard .nav{display:flex;align-items:center;gap:4px;margin-left:auto;flex:none}
  .replycard .nav+.x{margin-left:0}
  .nav .step{position:relative;width:36px;height:36px;border-radius:50%;background:var(--wk-surface);display:grid;place-items:center;
    color:var(--wk-text)}
  .nav .step::before{content:"";position:absolute;inset:-4px -2px}
  .nav .step:disabled{color:var(--wk-icon-muted);opacity:.45}
  .nav .count{font:var(--wk-t-caption);color:var(--wk-text-2);font-variant-numeric:tabular-nums;min-width:30px;text-align:center}
  .replycard.resizing{overflow:hidden;transition:opacity .18s ease-out,transform .18s ease-out,height .12s ease-out,top .12s ease-out}
  /* The conversation: the task on top; then, in time order, the agent's steps (a dot and
     small text), its notes and questions (bubbles on the leading side, the options as pills), the user's messages
     (trailing, with their state) and the reply; the composer at the bottom. */
  .talk{flex:1 1 auto;min-height:0;overflow:auto;margin:0 -20px;padding:0 20px;overscroll-behavior:contain;
    outline:none}
  .tl{display:flex;flex-direction:column;gap:10px;padding:2px 0}
  .tl .root{display:flex;gap:12px;align-items:flex-start;padding:12px;border-radius:14px;background:var(--wk-surface)}
  .tl .root .rt{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:4px}
  .tl .root .from{font:var(--wk-t-caption);color:var(--wk-text-2)}
  .tl .root p{margin:0;flex:1 1 auto;min-width:0;font:var(--wk-t-item);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;
    -webkit-user-select:text}
  .tl .stp{display:flex;gap:8px;align-items:baseline;padding:0 6px;font:var(--wk-t-step);color:var(--wk-text-2);overflow-wrap:anywhere}
  .tl .stp:has(.spin){align-items:center}
  .tl .stp i{width:5px;height:5px;border-radius:50%;background:var(--wk-icon-muted);flex:none;transform:translateY(-1px)}
  .tl .again{display:flex;flex-wrap:wrap;gap:8px;padding:0 6px}
  .tl .stp.ko{color:var(--wk-accent-text)}
  .tl .stp.ko i{background:var(--wk-accent)}
  .msg{display:flex;flex-direction:column;align-items:flex-start;gap:4px;max-width:88%;align-self:flex-start}
  .msg.me{align-self:flex-end;align-items:flex-end}
  .bub{padding:10px 14px;border-radius:18px;font:var(--wk-t-message);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;
    -webkit-user-select:text}
  .msg.ag .bub{background:var(--wk-surface);border-bottom-left-radius:6px}
  .msg.ag.ko .ask{color:var(--wk-accent-text)}
  .msg.me .bub{background:var(--wk-selected-bg);color:var(--wk-selected-fg);border-bottom-right-radius:6px}
  .msg.q.open .bub{box-shadow:inset 0 0 0 1px var(--wk-accent)}
  .bub .tag{display:block;margin-bottom:2px;font:var(--wk-t-overline);color:var(--wk-accent-text);letter-spacing:.04em;
    text-transform:uppercase}
  .bub .kd{display:block;font:var(--wk-t-caption);opacity:.75}
  .msg small{padding:0 6px;font:var(--wk-t-caption);color:var(--wk-text-2)}
  .opts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;white-space:normal}
  .opt{position:relative;display:flex;align-items:center;gap:6px;min-height:36px;padding:6px 14px;border-radius:18px;
    border:1px solid var(--wk-accent);
    background:var(--wk-bg);color:var(--wk-accent-text);font:var(--wk-t-button-sm);text-align:left}
  .opt .ck{display:grid;place-items:center;width:16px;height:16px;border-radius:5px;border:1.5px solid currentColor;flex:none}
  .opt.on{background:var(--wk-accent);border-color:var(--wk-accent);color:var(--wk-on-accent)}
  .opt:disabled{border-color:var(--wk-border);background:transparent;color:var(--wk-text-2)}
  .opt.chosen:disabled{border-color:transparent;background:var(--wk-accent-soft);color:var(--wk-on-accent-soft)}
  .opts .primary{height:36px;padding:0 14px 0 10px;font:var(--wk-t-button-sm)}
  .msg.rep{align-self:stretch;max-width:none;gap:6px}
  /* Its Markdown: a line of the text is one of these. The room between them is less than a line. */
  .md-heading{font:var(--wk-t-button)}
  .md b{font-weight:600}
  .md i{font-style:italic}
  .md-item{display:flex}
  .md-mark{flex:none;box-sizing:border-box;min-width:14px;padding-inline-end:4px;font-variant-numeric:tabular-nums}
  .md-words{flex:1 1 auto;min-width:0}
  .md-in1{padding-inline-start:14px}
  .md-in2{padding-inline-start:28px}
  .md-in3{padding-inline-start:42px}
  .md-quote{padding-inline-start:10px;border-inline-start:2px solid var(--wk-border);color:var(--wk-text-2)}
  .md-rule{height:1px;margin-block:8px;background:var(--wk-border)}
  .md code,.md-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em}
  .md code{padding:1px 4px;border-radius:4px;background:var(--wk-surface-2)}
  .md-code{width:fit-content;max-width:100%;box-sizing:border-box;margin-block:4px;padding:8px 10px;border-radius:8px;
    background:var(--wk-surface-2)}
  .md-gap{margin-top:8px}
  .bub a{color:var(--wk-accent-text);text-decoration:underline;text-underline-offset:2px}
  .msg.rep .bub{align-self:stretch;border:1px solid var(--wk-border);border-radius:14px;background:var(--wk-surface)}
  .msg.rep .acts{display:flex;align-items:center;justify-content:space-between;align-self:stretch}
  .msg.rep .acts .plain{height:36px;padding:0 10px}
  .composer{display:flex;flex-direction:column;gap:10px;flex:none}
  textarea.say{height:48px;min-height:48px;max-height:calc(5lh + 24px);padding:11px 13px}
  .replycard.short{gap:8px;padding-block:10px}
  .replycard.short textarea.say{max-height:calc(3lh + 24px)}
  .replycard.compact{gap:2px;padding:4px 12px;overflow:auto}
  .replycard.compact .talk{margin:0 -12px;padding:0 12px}
  .replycard.compact .composer{gap:2px}
  .replycard.compact textarea.say{height:36px!important;min-height:36px;max-height:36px;padding:5px 8px}
  .replycard .hide-keyboard{display:grid;place-items:center;flex:none;width:44px;height:44px;color:var(--wk-text);margin-left:auto}
  .replycard.compact .nav{margin-left:0}
  .tool{position:relative;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:var(--wk-text);flex:none}
  .tool:hover,.composer .round:hover{background:var(--wk-surface-2)}
  .tool::before{content:"";position:absolute;inset:-2px}
  .composer .foot{gap:4px}
  @container (max-width:340px){
    .foot .plain{padding:0 6px}
    .composer .foot{gap:2px}
    .composer .tool{width:38px}
    .composer .tool::before{inset:-1px}
  }
  /* «Send» keeps its word while it fits beside the tools. */
  @container (max-width:300px){
    .composer .primary{width:36px;padding:0;flex:none;justify-content:center}
    .composer .primary span{position:absolute;clip-path:inset(50%);width:1px;height:1px}
  }
  @container (max-width:285px){
    .card .foot{gap:4px}
    .card .foot .outline{margin-inline-end:8px}
    .card .foot .primary{width:36px;padding:0;flex:none;justify-content:center}
    .card .foot .primary span{position:absolute;clip-path:inset(50%);width:1px;height:1px}
    .composer .foot{gap:0}
    .composer .tool,.composer .round{width:36px;height:40px}
    .composer .tool::before{inset:0}
  }
  @container (max-width:260px){
    .compose .head{gap:4px}
    .replycard .head{gap:6px}
    .compose .head h2{font-size:min(20px,calc(20px*var(--wk-size)))}
    .replycard .nav{gap:0}
    .nav .step{width:30px;height:30px}
    .nav .count{min-width:26px}
    .replycard .foot{gap:1px}
    .replycard .foot .tool,.replycard .foot .round{width:32px}
  }
  .tvoice .vrow{height:76px}
  .tvoice .wave{height:44px}
  .tvoice .time{font-size:calc(24px*var(--wk-size));line-height:calc(30px*var(--wk-size))}
  .circle.ask{background:var(--wk-accent);color:var(--wk-on-accent);font:700 calc(18px*var(--wk-size))/1 var(--wk-display)}
  .row{cursor:pointer}
  .compose .chip{align-self:flex-start;max-width:100%;box-sizing:border-box;padding:3px 10px;border-radius:12px;
    background:var(--wk-accent-soft);color:var(--wk-on-accent-soft);
    font:var(--wk-t-caption);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

  /* The queue */
  .sheet .head .x{margin-left:0}
  .presence .linkage:not(.active){color:var(--wk-danger)}
  .presence{display:flex;align-items:center;margin-left:auto;min-height:44px;gap:4px;color:var(--wk-link-error);flex:none}
  .presence svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
  .presence .host-pair{display:flex;align-items:center;gap:2px;background:var(--wk-surface);border-radius:12px;padding:4px 5px}
  .presence .host-pair .linkage{opacity:.48}
  .presence .host-pair .linkage svg{width:14px}
  .presence .host-pair .linkage::after{display:none}
  .connection-help{color:var(--wk-danger);display:grid;place-items:center;flex:none;width:44px;height:44px}
  .connection-help svg{border:2px solid currentColor;border-radius:50%;padding:2px}
  .presence .active{color:var(--wk-success)}
  .presence .linkage{position:relative;display:grid;place-items:center;height:20px}
  .presence .linkage svg{stroke-width:1.5}
  @media(prefers-reduced-motion:no-preference){
    .presence:not(.resting)>.linkage.active svg{visibility:hidden}
    .presence:not(.resting) .linkage.active::after{content:"";position:absolute;width:5px;height:5px;border-radius:50%;background:currentColor;
      animation:flow 1.35s ease-in-out infinite alternate}
  }
  @keyframes flow{from{transform:translateX(calc(-1*var(--flow,4px)))}to{transform:translateX(var(--flow,4px))}}
  .lamp.attended{background:var(--wk-success)}
  .lamp.unattended{background:var(--wk-warning)}
  .lamp.disconnected{background:#f97316}
  .lamp.sealed.unattended,.lamp.sealed.echo,.lamp.sealed.waiting{background:#eab308}
  .lamp.offline{background:var(--wk-danger)}
  .lamp.checking{background:var(--wk-text-2)}
  .presence.checking,.presence.checking .linkage:not(.active){color:var(--wk-text-2)}   /* nothing is known yet: not red */
  .lamp{flex:none;width:10px;height:10px;margin:0 4px;border-radius:50%}
  .record-error{position:fixed;left:50%;bottom:max(32px,calc(var(--wk-under) + 8px));transform:translateX(-50%);z-index:2;max-width:85vw;
    padding:10px 14px;border-radius:12px;background:var(--wk-ink);color:var(--wk-paper);font:var(--wk-t-caption)}
  .why,.limit{margin:0;font:var(--wk-t-caption);color:var(--wk-text-2);flex:none}
  .seg{display:flex;gap:4px;min-height:44px;padding:4px;border-radius:22px;background:var(--wk-surface);flex:none}
  .seg button{position:relative;flex:1 1 0;min-width:min-content;min-height:36px;padding:0 8px;border-radius:18px;font:var(--wk-t-tab-off);
    color:var(--wk-text-2)}
  .seg button.on{font:var(--wk-t-tab);background:var(--wk-selected-bg);color:var(--wk-selected-fg)}
  .seg .lab{display:block;white-space:nowrap;font-variant-numeric:tabular-nums}
  /* Share the row equally except where a longer label needs more room. Only then try closer tabs,
     smaller letters and finally the count under its name (fitTabs()). */
  .seg:is([data-fit=tight],[data-fit=small],[data-fit=stack]){gap:2px}
  .seg:is([data-fit=tight],[data-fit=small],[data-fit=stack]) button{padding:0 5px}
  .seg:is([data-fit=small],[data-fit=stack]) button{font-size:calc(13px*var(--wk-size))}
  .seg[data-fit=stack]{border-radius:18px}
  .seg[data-fit=stack] button{padding:4px 5px;line-height:calc(16px*var(--wk-size));border-radius:14px}
  .seg[data-fit=stack] .lab .n{display:block}
  .seg[data-fit=stack] .lab .n i{display:none}
  .seg .lab i{font-style:normal}
  .seg button::before{inset:-4px -2px}
  .list{flex:1 1 auto;min-height:0;overflow:auto;margin:0 -20px -20px;padding:0 20px 20px;overscroll-behavior:contain}
  .sec{margin:16px 0 8px;font:var(--wk-t-overline);letter-spacing:.96px;text-transform:uppercase;color:var(--wk-text-2)}
  .list>.sec:first-child{margin-top:0}
  .empty{padding:24px 0 4px;text-align:center;font:var(--wk-t-caption);color:var(--wk-text-2)}
  .row{background:var(--wk-surface);border-radius:14px;padding:12px;margin-bottom:8px;user-select:none;-webkit-user-select:none;
    -webkit-touch-callout:none}
  .row:last-child{margin-bottom:0}
  /* What the card carries, beside the ✕ (as iOS): 36 square, radius 10, a 1 px edge. */
  .hthumb{position:relative;width:36px;height:36px;border-radius:10px;background:var(--wk-surface-2);color:var(--wk-text);display:grid;
    place-items:center;flex:none;overflow:hidden;margin-left:auto}
  .hthumb::after{content:"";position:absolute;inset:0;border-radius:inherit;border:1px solid var(--wk-border)}
  .compose .head .connection-help{margin-left:auto}
  .compose .head .connection-help:not([hidden])~button,.hthumb:not([hidden])~.x,.hthumb:not([hidden])+.hthumb{margin-left:0}
  /* Edit and Cancel without a long press or a right click: there for the keyboard and a screen reader alone. */
  .row{position:relative}
  .rowacts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
  .rowacts button{position:relative;display:flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:18px;
    background:var(--wk-surface-2);color:var(--wk-text);font:var(--wk-t-button-sm);white-space:nowrap}
  .rowacts button::before{content:"";position:absolute;inset:-4px 0}
  .row .more{position:absolute;top:8px;right:8px;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;
    background:var(--wk-bg);color:var(--wk-text);opacity:0;pointer-events:none}
  .row .more:focus-visible{opacity:1}
  .row .main{display:flex;align-items:center;gap:12px}
  .row .tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:4px}
  .row .tx b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-line;
    font:var(--wk-t-item);color:var(--wk-text);overflow-wrap:anywhere}
  .row .tx small.renewal{display:block;overflow:visible}
  .row .tx small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font:var(--wk-t-caption);
    color:var(--wk-text-2);overflow-wrap:anywhere}
  .thumb{width:56px;height:56px;border-radius:10px;background:var(--wk-surface-2);display:grid;place-items:center;flex:none;
    overflow:hidden;color:var(--wk-text)}
  .thumb img,.hthumb img{display:block;width:100%;height:100%;object-fit:cover;border-radius:inherit}
  .circle{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;flex:none}
  .circle.ok{background:var(--wk-selected-bg);color:var(--wk-selected-fg)}
  .circle.ko{background:var(--wk-accent-soft);color:var(--wk-on-accent-soft)}
  .circle.fu{position:relative;box-sizing:border-box;padding:0;background:none;border:2px solid var(--wk-icon-muted);cursor:pointer}
  .circle.fu::before{content:"";position:absolute;inset:-8px}
  .circle.fu:hover{border-color:var(--wk-text-2)}
  .circle.fu:focus-visible{outline:2px solid var(--wk-accent);outline-offset:2px}
  .fx{position:absolute;right:-5px;bottom:-5px;width:16px;height:16px;border-radius:50%;display:grid;place-items:center;
    box-shadow:0 0 0 2px var(--wk-surface);pointer-events:none}
  .fx.ok{background:var(--wk-success);color:var(--wk-selected-fg)}
  .fx.ko{background:var(--wk-accent);color:var(--wk-on-accent)}
  .circle.fu.ticked{border-color:transparent;background:var(--wk-selected-bg);color:var(--wk-selected-fg);
    transition:background .12s ease-out}
  .replycard .head:has(.fu:not([hidden])){gap:6px}
  .go,.outline{position:relative;height:36px;padding:0 14px;border-radius:18px;font:var(--wk-t-button-sm);flex:none;white-space:nowrap}
  .go{background:var(--wk-accent);color:var(--wk-on-accent)}
  .outline{border:1px solid var(--wk-border);color:var(--wk-text)}
  .stage.dark .outline{border-color:var(--wk-surface-2)}
  .link{position:relative;font:var(--wk-t-button-sm);color:var(--wk-accent-text);flex:none}
  /* The rotating corners must not extend the conversation's scroll range. */
  .spin{display:grid;flex:none;overflow:hidden}
  .spin>svg{animation:wk-spin .9s linear infinite}
  .prog{position:relative;height:4px;margin-top:10px;border-radius:2px;background:var(--wk-surface-2);overflow:hidden}
  .prog i{position:absolute;top:0;bottom:0;left:0;width:45%;border-radius:2px;background:var(--wk-accent);
    animation:wk-slide 1.8s ease-in-out infinite}
  @keyframes wk-spin{to{transform:rotate(360deg)}}
  @keyframes wk-slide{from{transform:translateX(-100%)}to{transform:translateX(225%)}}
  @keyframes wk-in{from{opacity:0}}
  @media (prefers-reduced-motion:reduce){.spin>svg,.prog i{animation:none}
    .dock,.dock.settle,.stage.ghost .card.shown,.stage.ghost .sheet.shown{transition:none}
    .replycard.resizing{transition:opacity .18s ease-out}
    .bar,.dock.open .bar,.mark>.face,.dock.open .mark>.face,.card,.sheet{transform:none!important}}
  .menu{position:fixed;min-width:180px;padding:6px;border-radius:14px;background:var(--wk-bg);pointer-events:auto;display:flex;
    flex-direction:column}
  .menu button{display:flex;align-items:center;gap:10px;height:44px;padding:0 12px;border-radius:10px;font:var(--wk-t-button);
    color:var(--wk-text);text-align:left}
  .menu button:hover{background:var(--wk-surface)}
  .menu [data-option="cancel"]{color:var(--wk-accent-text)}

  /* A task's capture or video, over everything: its thumbnail in the conversation opens it; ✕, a tap
     outside it or Escape close it. */
  .viewer{position:fixed;inset:0;pointer-events:auto;touch-action:none;overflow:hidden;display:grid;place-items:center;
    background:color-mix(in srgb,var(--wk-ink) 92%,transparent)}
  .viewer .vmedia{touch-action:none;display:grid;justify-items:center;gap:8px;max-height:calc(100dvh - 112px);overflow:auto}
  .viewer audio{max-width:calc(100vw - 32px);touch-action:auto}
  .viewer.near .vmedia{overflow:visible}
  .viewer .vmedia>p{margin:0;color:#fff;font:var(--wk-t-body)}
  .viewer[hidden]{display:none}
  .viewer .vmedia img,.viewer .vmedia video{display:block;max-width:calc(100vw - 32px);max-height:calc(100vh - 112px);border-radius:12px;
    background:var(--wk-ink)}
  /* A question before something is lost: Wink's own, so that the page goes on and it is there in any browser. */
  .asking{position:fixed;inset:0;display:grid;place-items:center;padding:16px;background:rgb(0 0 0/.32);pointer-events:auto}
  .askbox{position:relative;box-sizing:border-box;width:min(320px,100%);max-height:100%;padding:20px;border-radius:22px;
    background:var(--wk-bg);color:var(--wk-text);display:flex;flex-direction:column;gap:12px}
  .askbox h2{margin:0;font:var(--wk-t-title)}
  .askbox .what{min-height:0;overflow:auto;font:var(--wk-t-body);color:var(--wk-text-2);overflow-wrap:anywhere;display:grid;gap:4px}
  .askbox .answers{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;flex:none;margin-top:4px}
  .askbox .ko{color:var(--wk-accent-text)}
  .viewer .x{position:absolute;top:max(16px,env(safe-area-inset-top));right:max(16px,env(safe-area-inset-right))}
  .thumbbtn{position:relative;padding:0;border:0;background:none;border-radius:10px;cursor:zoom-in;flex:none}
  .thumbbtn .fx{right:-4px;bottom:-4px}
  .thumbbtn:focus-visible{outline:2px solid var(--wk-accent);outline-offset:2px}
  /* What to capture or record, and a pink frame round it while it is recorded. */
  .zonepick{position:fixed;inset:0;pointer-events:auto;background:color-mix(in srgb,var(--wk-ink) 38%,transparent);touch-action:none;
    cursor:crosshair}
  .zonepick .lab{position:absolute;left:50%;top:var(--wk-top);transform:translateX(-50%);height:30px;padding:0 10px;border-radius:8px;
    background:var(--wk-tooltip-bg);color:var(--wk-tooltip-fg);font:var(--wk-t-tooltip);line-height:calc(30px*var(--wk-size));
      white-space:nowrap}
  /* The open bar says that it is visible, whatever holds it. */
  .stage.picking>:not(.zonepick,.ink){visibility:hidden;opacity:0;transition:none}
  .zonepick .rect{position:absolute;border:2px dashed var(--wk-accent);border-radius:6px;
    background:color-mix(in srgb,var(--wk-paper) 10%,transparent)}
  .zbar{position:absolute;left:50%;transform:translateX(-50%);bottom:max(16px,env(safe-area-inset-bottom),calc(var(--wk-under) + 8px));
    width:min(440px,calc(100vw - 32px));
    display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px;border-radius:22px;background:var(--wk-bg);cursor:default}
  .zbar .hint{flex:1 0 100%;order:-1;margin:0;color:var(--wk-text-2);font:var(--wk-t-caption);text-align:center}
  .zbar .x{margin-left:0}
  .zbar .outline{height:44px;border:0;border-radius:22px;padding:0 16px;background:none;font:var(--wk-t-button)}
  .zbar .outline::before{display:none}
  .recframe{position:fixed;border:2px solid var(--wk-accent);border-radius:6px;pointer-events:none}
`;
