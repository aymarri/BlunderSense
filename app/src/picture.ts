/** A picture of a result, drawn on the device. The name is only on it when the visitor wants that. */
import { count, make } from "./dom.ts";
import { type Level, RARE } from "./level.ts";
import { COMMON, EDGES, heap, typical } from "./pile.ts";
import { type Decision, isBlunder } from "./types.ts";

const [WIDTH, HEIGHT, EDGE] = [1080, 1350, 76];
const ADDRESS = "aymarri.github.io/BlunderSense";
/** The colours of the light theme, on every device. A picture is looked at elsewhere. */
const PAPER = "#f7f8fd";
const INK = "#18225e";
const SOFT = "#566090";
const PEN = "#2f48c8";
const YOURS = "#c91f28";
const MARKER = "#ffe04a";
const HEAD = '"Besley Variable", Georgia, serif';
const TEXT = '"Instrument Sans Variable", system-ui, sans-serif';

/** What the picture says. "I" without a name, because the visitor is the one who shows it. */
export function headline(found: Level, name?: string): string {
  const who = name ? `${name} blunders` : "I blunder";
  const others = `others at ${name ? "this" : "my"} level`;
  const percent = Math.round(Math.abs(found.ratio - 1) * 100);
  if (found.high < 1) return `${who} about ${percent}% less often than ${others}.`;
  if (found.low > 1) return `${who} about ${percent}% more often than ${others}.`;
  return `${who} about as often as ${others}.`;
}

/** Cuts a text into lines that fit. */
export function wrapped(text: string, width: number, measure: (text: string) => number): string[] {
  const lines = [""];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    const longer = last ? `${last} ${word}` : word;
    if (last && measure(longer) > width) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines;
}

async function paint(decisions: Decision[], found: Level, name?: string): Promise<Blob> {
  // A canvas does not wait for typefaces.
  await Promise.all([`750 76px ${HEAD}`, `500 34px ${TEXT}`].map((font) => document.fonts.load(font)));
  const canvas = make("canvas", { width: WIDTH, height: HEIGHT });
  const pen = canvas.getContext("2d")!;
  const inside = WIDTH - 2 * EDGE;
  const write = (text: string, x: number, y: number, font: string, colour: string, side = "left") => {
    pen.font = font;
    pen.fillStyle = colour;
    pen.textAlign = side as CanvasTextAlign;
    pen.fillText(text, x, y);
  };
  pen.fillStyle = PAPER;
  pen.fillRect(0, 0, WIDTH, HEIGHT);

  pen.font = `750 76px ${HEAD}`;
  const lines = wrapped(headline(found, name), inside, (text) => pen.measureText(text).width);
  lines.forEach((line, i) => write(line, EDGE, 150 + 92 * i, `750 76px ${HEAD}`, INK));

  const [floor, start] = [960, 150 + 92 * lines.length];
  const blunders = decisions.filter(isBlunder).map((d) => d.chance);
  const gap = 18;
  const room = { width: inside, tallest: floor - start - 20, gap, radii: [17, 3] as [number, number] };
  const { each, radius, dots, lines: usual } = heap(blunders.sort((a, b) => a - b), typical(decisions), room);
  const tone = (column: number) => (column < COMMON ? YOURS : PEN);
  for (const { x, y, column } of dots) {
    pen.fillStyle = tone(column);
    pen.beginPath();
    pen.arc(EDGE + x, floor + y, radius, 0, 2 * Math.PI);
    pen.fill();
  }
  for (let column = 0; column <= EDGES.length; column++) {
    const x = EDGE + column * (each + gap);
    pen.fillStyle = tone(column);
    pen.fillRect(x, floor, each, 7);
    if (column === EDGES.length) break;
    const label = String(Math.round(EDGES[column] * 100));
    const border = EDGES[column] === RARE;
    write(label, x + each + gap / 2, floor + 50, `${border ? 700 : 500} 32px ${TEXT}`, border ? INK : SOFT, "center");
  }
  pen.lineCap = "round";
  for (const { x, y } of usual) {
    for (const [width, colour] of [[14, PAPER], [6, INK]] as const) {
      pen.strokeStyle = colour;
      pen.lineWidth = width;
      pen.beginPath();
      pen.moveTo(EDGE + x - 4, floor + y);
      pen.lineTo(EDGE + x + each + 4, floor + y);
      pen.stroke();
    }
  }
  write("Rare", EDGE, floor + 100, `700 34px ${TEXT}`, YOURS);
  write("in 100 players go wrong there", WIDTH / 2, floor + 100, `500 34px ${TEXT}`, SOFT, "center");
  write("Common", WIDTH - EDGE, floor + 100, `700 34px ${TEXT}`, PEN, "right");

  const facts =
    `Every dot is one of ${count(found.blunders, "blunder")} in ${count(found.games, "game")}. The lines ` +
    "show a typical player in the same positions.";
  pen.font = `500 34px ${TEXT}`;
  const said = wrapped(facts, inside, (text) => pen.measureText(text).width);
  said.forEach((line, i) => write(line, EDGE, floor + 176 + 46 * i, `500 34px ${TEXT}`, INK));

  write("BlunderSense", EDGE, HEIGHT - 62, `750 40px ${HEAD}`, INK);
  pen.font = `600 32px ${TEXT}`;
  const wide = pen.measureText(ADDRESS).width;
  pen.fillStyle = MARKER;
  pen.fillRect(WIDTH - EDGE - wide - 12, HEIGHT - 98, wide + 24, 50);
  write(ADDRESS, WIDTH - EDGE, HEIGHT - 62, `600 32px ${TEXT}`, INK, "right");

  return new Promise((done, fail) =>
    canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("No picture."))), "image/png"),
  );
}

/** The picture with a switch for the name, and buttons to share or save it. */
export async function sharing(decisions: Decision[], found: Level, name?: string): Promise<HTMLElement> {
  const image = make("img", { width: WIDTH, height: HEIGHT, class: "shared-picture" });
  const save = make("a", { class: "plain", download: "blundersense.png" }, "Save the picture");
  let file: File;
  const share = make(
    "button",
    {
      type: "button",
      class: "main",
      // Somebody who changes their mind closes the menu, and that counts as an error.
      onclick: () => void navigator.share({ files: [file] }).catch(() => {}),
    },
    "Share it",
  );
  const box = make("input", { type: "checkbox", onchange: () => void draw() });
  const draw = async () => {
    const named = box.checked;
    const blob = await paint(decisions, found, named ? name : undefined);
    // Changed again in the meantime, so the next picture is the right one.
    if (named !== box.checked) return;
    file = new File([blob], "blundersense.png", { type: "image/png" });
    if (image.src) URL.revokeObjectURL(image.src);
    image.src = save.href = URL.createObjectURL(blob);
    image.alt = headline(found, named ? name : undefined);
    share.hidden = !navigator.canShare?.({ files: [file] });
  };
  await draw();
  return make(
    "div",
    { class: "sharing" },
    image,
    name && make("label", {}, box, `Put my name on it (${name})`),
    make("div", { class: "row" }, share, save),
    make("p", { class: "soft" }, "Drawn on this device. Nothing was sent anywhere."),
  );
}
