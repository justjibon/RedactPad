/* RedactPad 2.0 boot: runs after renderer.js and every features/*.js file have loaded. */
window.atlas.onLockRequest(reason => { if (data) lock(reason); }); // F4: "sleep" | "screen" | "panic" from the main process
applyTheme();
gate();
