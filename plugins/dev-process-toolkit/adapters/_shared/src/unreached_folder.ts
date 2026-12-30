// unreached_folder — what a commit or PR hook says when the command's folder was
// chosen by a part that may not be reached.

import { type CheckoutRootLookup, HOME_NOT_READ, type Unreached } from "./shell_invocations";

/** The longest command shown whole. */
const MAX_SHOWN = 300;
/** How much of a longer command is shown. */
const SHOWN_START = 80;

/**
 * The finding that counts: none when every folder the command could be in is
 * literal and lies in one checkout, since either way the same one is checked.
 */
export function countedUnreached(unreached: Unreached | undefined, roots: CheckoutRootLookup): Unreached | undefined {
  if (unreached === undefined) return undefined;
  const found = unreached.dirs.map((dir) => (dir === null ? null : roots(dir)));
  const oneCheckout = found.every((root) => root !== null && root === found[0]);
  return oneCheckout ? undefined : unreached;
}

/** A folder as one shell word. */
function quoted(folder: string): string {
  return /^[A-Za-z0-9_./@:+,=-]+$/.test(folder) ? folder : `'${folder.replaceAll("'", "'\\''")}'`;
}

/** The two strings of the refusal: what happened, and what to do. */
export function unreachedRefusal(unreached: Unreached): { what: string; remedy: string } {
  const word =
    unreached.unreadWord === undefined
      ? null
      : `\`${unreached.unreadWord}\` stands where a git command should be, so the hook can't tell what git runs either.`;
  if (unreached.part === HOME_NOT_READ) {
    return {
      what:
        "this command mentions `HOME` itself, so the hook does not read the `~` or `$HOME` in its folder and cannot " +
        "tell which checkout to check. Nothing of this command has run.",
      remedy:
        "Run the receipt call on its own, then this command again with its folder written out in full, " +
        "without `~` or `$HOME`. " +
        (word === null ? "The rest can stay as it is." : `Write the git command out too: ${word}`),
    };
  }
  const what =
    `a part of this command may not be reached (\`${unreached.part}\`), and it chooses the folder the command ` +
    `works in, so the hook cannot tell which checkout to check. Nothing of this command has run.`;
  const steps = [
    "Run the earlier parts of the command first, then the receipt call on its own, then this command, then any later parts.",
  ];
  const form = unreached.form;
  if (word !== null) {
    steps.push(`Write it as a command of its own, with the folder and the git command written out: ${word}`);
  } else if (form?.by !== undefined) {
    steps.push(`Write it as a command of its own, not behind \`${form.by}\`, with the folder and the message written out.`);
  } else if (form !== undefined) {
    const long = form.text.includes("\n") || form.text.length > MAX_SHOWN;
    const text = long ? `${form.text.split("\n")[0]!.slice(0, SHOWN_START)} …` : form.text;
    const move =
      form.folder === undefined ? "" : `cd ${form.folder === null ? "<folder>" : quoted(form.folder)} && `;
    steps.push(`Its plain form: \`${move}${text}\`.`);
    if (long) steps.push("Keep the rest of its words as written.");
    else if (text.includes("<<")) steps.push("Keep its here-document as written.");
    if (form.piped === true) steps.push("It reads from a pipe: give it that input again.");
    if (form.folder === null) steps.push("The folder is not literal: write it out in full.");
    if (form.missing.length > 0) steps.push(`Missing values, to fill in yourself: ${form.missing.join(", ")}.`);
  }
  return { what, remedy: steps.join(" ") };
}
