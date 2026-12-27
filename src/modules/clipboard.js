/**
 * Puts text on the clipboard, and says whether it got there.
 *
 * The browser may refuse, or have no clipboard to offer: it is missing outside
 * a secure page. Resolves to false for either and never rejects, so a caller
 * cannot say "copied" without having asked. Call it straight from the tap —
 * Safari refuses a write that comes after waiting for something else.
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
