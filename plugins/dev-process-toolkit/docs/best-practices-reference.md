# Best-Practices Reference

Read this file only when `specs/best-practices.yaml` has entries. With no manifest, or with `best_practices: []`, nothing here applies.

A document registered in the manifest is a rule for the project's code. A design may break one rule of it on purpose. That is a **departure**, and it needs the operator's approval.

## The departures file

Approved departures are kept in `specs/best-practices-departures.yaml`, tracked in git:

```yaml
departures:
  - id: dep-0123456789ab
    document: api-rules
    quote: "Every handler returns a typed result."
    reason: "The old client needs a plain body."
    files: ["src/legacy/**"]
    fr: ABC-12
    approved: question
    date: 2026-01-31
```

- `id` is computed from the document, the quote, the reason and the globs. A change to any of them gives another id, so an approval never moves to other text.
- `quote` is at least one whole sentence or line of the document, at least four words long, or at least 12 characters without punctuation when its language puts no spaces between words, not a heading, and in the document word for word. Runs of white space count as one space. A stop after an abbreviation such as "e.g.", or before a small letter, ends no sentence.
- `reason` is at most 300 characters and holds no absolute path.
- `approved` says how the operator approved it: `question` or `answers`.
- `files` holds globs relative to the repository root. An absolute path or a home path is refused.
- `fr` is the name of the FR's file. It is `""` only while the FR has no id.
- Every key is required and no other key is allowed.

Don't write a row by hand: a row counts only as described below. To withdraw an approval, delete its row. That needs no question.

## Getting a departure approved

1. Print the question. It is refused when a value breaks a rule above, when a value is not one readable line or holds invisible characters, or when a glob covers everything. Globs know `*`, `**` and `?`. A `{`, a `[` or a leading `!` stands for itself, so it is accepted only when the glob matches a file, now or at the base; for alternatives pass several `--glob`.

   ```bash
   bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/best_practices_departure.ts" ask --document <name> --quote "<sentence>" --reason "<text>" --glob "<glob>" --fr <FR id>
   ```

   `--fr` takes the tracker id, or the `id:` line in a project without a tracker. An id without an FR file is refused.

2. Ask the operator exactly the question it printed, with `AskUserQuestion`. Change no word, label or description.
3. Run the same command with `approve` instead of `ask`. It reads the operator's answer from this session's transcript, writes the row and then its receipt. If it prints a note from the operator, follow it.

The operator's latest decision about a departure counts. A later question that names the same id in other words ends an approval, so don't mention the id in other questions. `approve` refuses when there is none or when it is a no, and says what to do. After a row was deleted, only a new answer approves it again.

One row covers every FR. When the row counts already, both commands print ``already approved as `<id>` for `<FR>` ``, and nothing is asked or written.

### Without an operator

In a run where nobody can be asked, the operator's prompt can hold this line in its `<dpt:answers>v1` block, next to the auto-approve marker:

```
best_practices_departure.<document name>: approve
```

It approves **any** departure from that document, until the operator's next message, or until the question is asked. So run `approve` first: when the line is there, nothing has to be asked. A message with two answers blocks approves nothing.

## Which rows count

A row counts when its document is still registered and still holds the quote, and one of these is true:

- The same row, unchanged, is in the file at the base.
- A receipt in this checkout holds the row's digest.

Any other row does not count, and the code must follow the document there.

The **base** is the merge base of `HEAD` and the trunk ref. The trunk ref is the first of these that exists:

1. `origin/HEAD`. It is skipped when it dangles, and when it names the checked-out branch while `origin/main` or `origin/master` exists.
2. `origin/main`, then `origin/master`.
3. The local `main`, then `master`, only when none of the refs above exists.

Every output that depends on the base names it: `base: <sha> (origin/main)`, or `base: none found`.

## Listing the rows

```bash
bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/best_practices_departure.ts" list "<projectRoot>"
```

It prints the base line, a note for each file that is broken at the base, and one line per row: `counts`, or `does not count: <reason>`. A manifest or departures file that is broken today is refused by name, with exit code 1.

`/gate-check` probe #92 reads the same rows. It fails on a malformed file, and on a row whose document is no longer registered or no longer holds the quote. A new row without a receipt is a note only, because another checkout or CI never has the receipt.

## Limits

- The check is built against accidents and shortcuts. It doesn't prove who wrote an answer, and it doesn't protect local files or refs against deliberate change. The printed base line shows which ref was used.
- In another checkout, a branch's new row does not count until the operator is asked again there.
- In a repository with no remote, the base on the trunk itself is `HEAD`, so approve departures on a branch there.
- When you work directly on a trunk that `origin/HEAD` names, such as `develop`, and `origin/main` or `origin/master` exists too, the base comes from that other ref and can be too old. A row that is new since that older base counts only with a receipt.
- Deleting a row takes it out of the file, but its receipts stay in this checkout. The same row put back there counts again.
- Two projects inside one repository are not told apart: an answer given while working on one can approve the same departure in the other. The same holds for two repositories when the session works in a folder above both.
- After a yes to the question, a plain later message does not end the approval. A withdrawal is known only in the checkout where it happened, and only while its `.dpt/` is there.
- The transcript is read as it lies on disk. An answer in a part of the conversation that was rewound still counts, and a damaged line is skipped.
- The quote rule reads Markdown by line, not with a full parser. In very rare shapes, such as code fences that don't pair up, it can take a heading for a quote, or refuse a real one.
