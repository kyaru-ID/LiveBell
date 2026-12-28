import { useState } from "react";
import { Button } from "../ui";

type Props = {
  words: string[];
  onSave: (words: string[]) => Promise<boolean>;
};

export function BlockedWordsEditor({ words, onSave }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const saved = words.join("\n");
  const changed = draft !== null && draft !== saved;
  async function save() {
    if (!changed) return;
    const clean = draft.split(/\r?\n/).map(word => word.trim()).filter(Boolean);
    if (await onSave([...new Set(clean)])) setDraft(null);
  }
  return (
    <details className="min-w-0 rounded-lg border border-drift-line bg-[var(--drift-ui-raised)] px-4 text-xs">
      <summary className="cursor-pointer py-3 text-[13px] font-semibold">
        屏蔽词 · {words.length} 个{changed && "（未保存）"}
      </summary>
      <div className="grid gap-2 pb-3">
        <label className="grid gap-2 text-[var(--drift-ui-muted)]">
          每行一个词，正文包含任一词就隐藏。屏蔽优先于高亮。
          <textarea aria-label="屏蔽词" rows={4} value={draft ?? saved}
            className="drift-input min-w-0 resize-y rounded-drift border p-2 leading-5"
            onChange={event => setDraft(event.currentTarget.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <Button size="sm" disabled={!changed} onClick={() => setDraft(null)}>撤销修改</Button>
          <Button size="sm" variant="primary" disabled={!changed} onClick={save}>保存屏蔽词</Button>
        </div>
      </div>
    </details>
  );
}
