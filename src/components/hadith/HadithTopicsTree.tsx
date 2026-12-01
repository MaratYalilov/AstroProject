import { useEffect, useState, type MouseEvent, type ReactElement } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { HadithTopicNode } from '../../lib/hadith/hadithTopicsReader';

export default function HadithTopicsTree({ nodes, activeId, openTopicIds, openTopic, follow }: {
  nodes: HadithTopicNode[];
  activeId?: string;
  openTopicIds: string[];
  openTopic: (href: string) => void;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const [collapsedTopic, setCollapsedTopic] = useState<string>();
  useEffect(() => { setCollapsedTopic(undefined); }, [activeId]);

  function renderNodes(items: HadithTopicNode[]): ReactElement {
    return <ul className="reader-chapters">{items.map(node => {
      const selected = node.id === activeId;
      const inOpenPath = openTopicIds.includes(node.id);
      const expanded = inOpenPath && node.id !== collapsedTopic;
      const current = selected ? 'page' : undefined;
      const row = `reader-chapter-row reader-index-row${selected ? ' is-selected' : ''}`;
      return <li key={node.id}>
        {node.children.length ? <>
          <button type="button" className={row} aria-expanded={expanded} aria-current={current} onClick={() => {
            if (inOpenPath) setCollapsedTopic(expanded ? node.id : undefined);
            else openTopic(node.href);
          }}>
            {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}<span>{node.title}</span>
          </button>
          {expanded && renderNodes(node.children)}
        </> : <a className={row} aria-current={current} href={node.href} onClick={event => follow(event, node.href)}><span>{node.title}</span></a>}
      </li>;
    })}</ul>;
  }

  return renderNodes(nodes);
}
