/**
 * The QR code the agent's CLI draws in the terminal (`vta-agent-memory hcp connect` without `--no-qr`), turned into an
 * SVG the test site can show. No QR library: the CLI has already encoded the link; this only redraws its picture.
 *
 * The CLI draws for a dark terminal by default: a full block is two LIGHT squares (top and bottom), a space is two
 * dark squares, an upper half block is light on top and dark below, a lower half block the other way round. Each
 * character is one square wide and two squares tall. The quiet zone around the code is light, as a scanner needs.
 *
 * Pure: text in, values out.
 *
 * @module e2e/lab-agent-connect/hcp-site/qr
 */

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

/** For each character: [top is dark, bottom is dark], for the CLI's default (dark terminal) drawing. */
const CELLS = new Map([
  ["█", [false, false]],
  [" ", [true, true]],
  ["▀", [false, true]],
  ["▄", [true, false]],
]);

/** True when a line is made only of the four characters the QR drawing uses (and is not empty). */
const isQrLine = (line) => line.length > 0 && [...line].every((c) => CELLS.has(c)) && line.includes("█");

/**
 * The QR code's squares from the CLI's stderr: the first run of QR lines, as rows of booleans (true = dark), or null
 * when the text holds no complete drawing (fewer than 10 lines, lines of different widths, or not square).
 *
 * Square, because a QR code is: its rows (two per line) must match its width, give or take the last line's half. The
 * CLI writes its drawing a line at a time and the site reads stderr while it is still coming, so a drawing can be read
 * when only its top part has arrived (a long code's drawing is more than one read). That part has whole lines of the
 * same width, so only its shape tells it apart: refused here, the site reads again until the whole drawing is in.
 */
export function parseTerminalQr(text) {
  const lines = String(text ?? "")
    .replace(ANSI, "")
    .split("\n")
    .map((l) => l.replace(/\r$/, ""));
  const start = lines.findIndex(isQrLine);
  if (start < 0) return null;
  const block = [];
  for (let i = start; i < lines.length && isQrLine(lines[i]); i++) block.push(lines[i]);
  if (block.length < 10) return null;
  const width = [...block[0]].length;
  if (block.some((l) => [...l].length !== width)) return null;
  if (Math.abs(block.length * 2 - width) > 1) return null;
  const rows = [];
  for (const line of block) {
    const top = [];
    const bottom = [];
    for (const c of line) {
      const [t, b] = CELLS.get(c);
      top.push(t);
      bottom.push(b);
    }
    rows.push(top, bottom);
  }
  return rows;
}

/** An SVG of the squares: dark squares black on white, `scale` pixels each. Only numbers go into the markup. */
export function qrSvg(rows, scale = 6) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const s = Math.max(1, Math.floor(scale));
  const w = rows[0].length * s;
  const h = rows.length * s;
  const rects = [];
  rows.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) rects.push(`<rect x="${x * s}" y="${y * s}" width="${s}" height="${s}"/>`);
    }),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges"><rect width="${w}" height="${h}" fill="#fff"/><g fill="#000">${rects.join("")}</g></svg>`;
}
