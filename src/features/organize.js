/* RedactPad 2.0 — organize (Track O1): views (boards, smart lists, tags), tiles with tags / template icon / due badge,
   Ctrl+K quick switcher, due dates (badges, "Due soon" list, unlock toast, the card panel's date + tag inputs),
   board drag-reorder and emoji. Also owns in renderer.js: renderShell, renderNav, renderCards, cardMenu, showBoardForm, showBoardManager. */

// Switch what the main area shows. v = {type:"board", id?} | {type:"smart", id:"pinned"|"recent"|"attachments"|"due"|"trash"} | {type:"tag", tag}
function setView(v) { // fallback until organize.js lands: boards render as in 1.3, the Trash list through renderTrashView
  view = v.type === "board" ? { type: "board" } : v;
  if (v.type === "board" && v.id) boardId = v.id;
  search = ""; const s = $("#search"); if (s) s.value = "";
  renderNav(); renderCards(true);
  if (view.type === "smart" && view.id === "trash") renderTrashView($("#content"));
}
// Card panel: the #info row in both modes — view: due pill + tag chips; edit: Due date input + Clear and the Tags input.
function wireCardInfo(ctx) { }
// Ctrl+K (no dialog open): jump to any card or board.
function openSwitcher() { }
// After unlock: "N cards are due soon" toast with a View action, if any card is overdue or due soon.
function dueSoonToast() { }
