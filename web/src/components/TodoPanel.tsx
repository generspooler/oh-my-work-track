import { useState } from 'react';
import type { Todo } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { matchesText, renderMarkdown, toastError } from '../util.ts';

interface Props {
  todos: Todo[];
  q: string;
  onChanged: () => void;
}

export function TodoPanel({ todos, q, onChanged }: Props) {
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);

  const visible = q ? todos.filter((t) => matchesText([t.content], q)) : todos;
  const open = visible.filter((t) => !t.done);
  const done = visible.filter((t) => t.done);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const add = () => {
    const content = draft.trim();
    if (!content) return;
    setDraft('');
    run(() => api.createTodo(content));
  };

  const dropOn = (targetId: number) => {
    if (dragId === null || dragId === targetId) return;
    const ids = todos.filter((t) => !t.done && t.id !== dragId).map((t) => t.id);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    run(() => api.reorderTodos(ids));
  };

  const row = (todo: Todo) => (
    <li
      key={todo.id}
      className={`todo${todo.done ? ' is-done' : ''}${overId === todo.id ? ' is-drop-before' : ''}`}
      draggable={!todo.done && editingId !== todo.id}
      onDragStart={() => setDragId(todo.id)}
      onDragEnd={() => {
        setDragId(null);
        setOverId(null);
      }}
      onDragOver={(e) => {
        if (dragId === null || todo.done) return;
        e.preventDefault();
        setOverId(todo.id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dropOn(todo.id);
        setOverId(null);
      }}
    >
      <input
        type="checkbox"
        className="todo__check"
        checked={todo.done}
        aria-label={todo.done ? '标记为未完成' : '标记为完成'}
        onChange={() => run(() => api.updateTodo(todo.id, { done: !todo.done }))}
      />
      {editingId === todo.id ? (
        <input
          className="input input--bare todo__edit"
          autoFocus
          defaultValue={todo.content}
          onBlur={(e) => {
            const content = e.target.value.trim();
            setEditingId(null);
            if (content && content !== todo.content) run(() => api.updateTodo(todo.id, { content }));
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditingId(null);
            }
          }}
        />
      ) : (
        <span
          className="todo__text md md--inline"
          onDoubleClick={() => setEditingId(todo.id)}
          dangerouslySetInnerHTML={{ __html: renderMarkdown(todo.content) }}
        />
      )}
      <span className="todo__tools">
        <button type="button" className="icon-btn" title="编辑" onClick={() => setEditingId(todo.id)}>
          ✎
        </button>
        <button
          type="button"
          className="icon-btn icon-btn--danger"
          title="删除"
          onClick={() => confirm(`删除待办「${todo.content}」？`) && run(() => api.deleteTodo(todo.id))}
        >
          ×
        </button>
      </span>
    </li>
  );

  return (
    <section className="side-card todos" aria-label="待办">
      <header className="todos__head">
        <h2 className="column__title">待办</h2>
        <span className="column__count">{open.length}</span>
      </header>
      <input
        className="input todos__add"
        placeholder="添加待办，回车保存"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && add()}
      />
      {open.length ? <ul className="todos__list">{open.map(row)}</ul> : <p className="todos__empty">{q ? '没有匹配的待办' : '没有待办'}</p>}
      {done.length > 0 && (
        <div className="todos__done">
          <div className="todos__done-head">
            <button type="button" className="fold-toggle" onClick={() => setShowDone(!showDone)}>
              {showDone ? '▾' : '▸'} 已完成 {done.length}
            </button>
            {showDone && (
              <button type="button" className="icon-btn" onClick={() => run(() => api.archiveDoneTodos())}>
                清理
              </button>
            )}
          </div>
          {showDone && <ul className="todos__list">{done.map(row)}</ul>}
        </div>
      )}
    </section>
  );
}
