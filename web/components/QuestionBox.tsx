"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import { useQuestion } from "@/lib/dialog";
import { useT } from "@/lib/i18n";

/** Shows the question lib/dialog.ts is asking, if any. Mounted once, with the app. */
export default function QuestionBox() {
  const q = useQuestion();
  return q ? <Box key={q.title + (q.text ?? "")} q={q} /> : null;
}

function Box({ q }: { q: NonNullable<ReturnType<typeof useQuestion>> }) {
  const T = useT();
  const [text, setText] = useState(q.value ?? "");
  return (
    <Sheet label={q.title} onClose={() => q.answer(null)}>
      <form className="space-y-3 p-5" onSubmit={(ev) => { ev.preventDefault(); q.answer(text); }} data-testid="question">
        <h2 className="font-display text-2xl">{q.title}</h2>
        {q.text && <p className="whitespace-pre-line text-sm text-muted">{q.text}</p>}
        {q.value != null && <input autoFocus value={text} onChange={(ev) => setText(ev.target.value)} placeholder={q.placeholder} aria-label={q.title} className="field w-full" />}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost text-sm" onClick={() => q.answer(null)}>{q.no ?? T("Cancel")}</button>
          <button className={`btn text-sm ${q.danger ? "!bg-nope" : ""}`}>{q.yes}</button>
        </div>
      </form>
    </Sheet>
  );
}
