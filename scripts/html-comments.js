// HTML comments (<!-- ... -->) are notes for the author, not part of the page: a src or href written in one
// is never loaded or followed by a browser. The checks read pages through blankComments so they skip them (BLO-28).
//
// blankComments replaces every comment with spaces, keeping its newlines, so character positions and line
// numbers in error messages stay the same as in the file. A comment left open runs to the end, as in a browser.
export const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

export function blankComments(text) {
  return text.replace(COMMENT, c => c.replace(/[^\n]/g, ' '));
}
