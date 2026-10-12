import { useState } from 'react';
import type { Link } from '../../../shared/types.ts';
import { guessLinkName, isUrl, linkKind } from '../util.ts';

const KIND_MARK = { feishu: '飞', github: 'GH', web: '↗' } as const;

export function LinkMark({ url }: { url: string }) {
  const kind = linkKind(url);
  return <span className={`link-mark link-mark--${kind}`}>{KIND_MARK[kind]}</span>;
}

/** 只读链接，点击在新标签打开 */
export function LinkBadge({ link }: { link: Link }) {
  return (
    <a
      className="link-badge"
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      title={link.url}
      onClick={(e) => e.stopPropagation()}
    >
      <LinkMark url={link.url} />
      <span className="link-badge__name">{link.name}</span>
    </a>
  );
}

/** 可编辑的链接条：名称可直接改，× 删除 */
export function LinkChips({ links, onChange }: { links: Link[]; onChange: (links: Link[]) => void }) {
  if (!links.length) return null;
  return (
    <div className="link-chips">
      {links.map((link, i) => (
        <span className="link-chip" key={i} title={link.url}>
          <LinkMark url={link.url} />
          <input
            className="link-chip__name"
            value={link.name}
            size={Math.max(4, link.name.length + 1)}
            aria-label="链接名称"
            onChange={(e) => onChange(links.map((l, j) => (j === i ? { ...l, name: e.target.value } : l)))}
          />
          <button
            type="button"
            className="chip-x"
            aria-label="移除链接"
            onClick={() => onChange(links.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** 事项详情里的链接编辑器：已有链接 + 添加一行 */
export function LinksEditor({ links, onChange }: { links: Link[]; onChange: (links: Link[]) => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');

  const add = () => {
    const u = url.trim();
    if (!isUrl(u)) return;
    onChange([...links, { url: u, name: name.trim() || guessLinkName(u) }]);
    setUrl('');
    setName('');
  };

  return (
    <div className="links-editor">
      {links.map((link, i) => (
        <div className="links-editor__row" key={i}>
          <LinkMark url={link.url} />
          <input
            className="input input--bare links-editor__name"
            value={link.name}
            aria-label="链接名称"
            onChange={(e) => onChange(links.map((l, j) => (j === i ? { ...l, name: e.target.value } : l)))}
          />
          <a className="links-editor__url" href={link.url} target="_blank" rel="noopener noreferrer">
            {link.url}
          </a>
          <button
            type="button"
            className="icon-btn"
            aria-label="移除链接"
            onClick={() => onChange(links.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      <div className="links-editor__add">
        <input
          className="input"
          placeholder="粘贴链接 URL"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && add()}
        />
        <input
          className="input"
          placeholder={isUrl(url) ? guessLinkName(url) : '名称（可选）'}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && add()}
        />
        <button type="button" className="btn" disabled={!isUrl(url)} onClick={add}>
          添加
        </button>
      </div>
    </div>
  );
}

export function PeopleInput({
  people,
  suggestions,
  onChange,
}: {
  people: string[];
  suggestions: string[];
  onChange: (people: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const names = draft
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length) onChange([...new Set([...people, ...names])]);
    setDraft('');
  };
  return (
    <div className="people-input">
      {people.map((p) => (
        <span className="person-chip" key={p}>
          {p}
          <button type="button" className="chip-x" aria-label={`移除 ${p}`} onClick={() => onChange(people.filter((x) => x !== p))}>
            ×
          </button>
        </span>
      ))}
      <input
        className="input input--bare people-input__field"
        placeholder={people.length ? '' : '输入姓名，回车添加'}
        value={draft}
        list="people-suggestions"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') add();
          if (e.key === 'Backspace' && !draft && people.length) onChange(people.slice(0, -1));
        }}
      />
      <datalist id="people-suggestions">
        {suggestions
          .filter((s) => !people.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
    </div>
  );
}
