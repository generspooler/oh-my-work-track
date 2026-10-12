import { useState } from 'react';
import { api } from '../api.ts';
import { renderLinksNote, toastError } from '../util.ts';

interface Props {
  note: string;
  q: string;
  onChanged: () => void;
}

const PLACEHOLDER = `每行一条，支持缩进分组，例如：

解决方案
* omni-harness
    * 商业化跟踪：https://…
    * 代码仓：https://…`;

export function LinksPanel({ note, q, onChanged }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const startEdit = () => {
    setDraft(note);
    setEditing(true);
  };

  const save = async () => {
    try {
      if (draft.trim() !== note) await api.saveLinksNote(draft);
      setEditing(false);
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const html = editing ? '' : renderLinksNote(note, q);

  return (
    <section className="side-card quick-links" aria-label="常用链接">
      <header className="todos__head">
        <h2 className="column__title">常用链接</h2>
        <span className="quick-links__tools">
          {editing ? (
            <>
              <button type="button" className="icon-btn" onClick={() => setEditing(false)}>
                取消
              </button>
              <button type="button" className="icon-btn" onClick={save}>
                保存
              </button>
            </>
          ) : (
            <button type="button" className="icon-btn" title="编辑" onClick={startEdit}>
              ✎
            </button>
          )}
        </span>
      </header>
      {editing ? (
        <textarea
          className="input quick-links__edit"
          autoFocus
          rows={14}
          placeholder={PLACEHOLDER}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              save();
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditing(false);
            }
          }}
        />
      ) : html ? (
        <div className="md quick-links__body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <p className="todos__empty">
          {q && note ? '没有匹配的链接' : '还没有链接，点 ✎ 把常用文档粘贴进来'}
        </p>
      )}
    </section>
  );
}
