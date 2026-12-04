/* RedactPad 2.0 boot: runs after renderer.js and every features/*.js file have loaded. Subscribes to main once. */
window.atlas.onLockRequest?.(reason => { lastLockRequest = reason; lock(reason); }); // F4: sleep | screen | panic | quit (panic hides the screen even before the guard)
window.atlas.onLocked?.(reason => lockedByMain(reason)); // main wiped the session itself (lock deadline passed)
window.atlas.onProgress?.(p => onProgressEvent(p)); // {op: upgrade | adopt | export | restore, done, total}
applyTheme();
gate();
