import type { CSSProperties, ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';

import '@/styles/jade-stories.css';

import { PoweredByButton } from './Bits';
import type { Story } from './useStory';

export type StoryItem = { title: string; line: string; tag?: string };

/**
 * The stories under a picture that plays by itself (Sky, 26 Dec 2026): they
 * read as captions, the line over the one playing fills, and any of them can
 * be picked. The only button beside them says what moves the money.
 */
export default function StoryBar({ story: s, items, label }: { story: Story; items: StoryItem[]; label: string }): ReactNode {
  return (
    <div className="jls-bar">
      <ol aria-label={label}>
        {items.map((it, i) => (
          <li key={it.title}>
            <button type="button" aria-current={i === s.k || undefined} onClick={() => s.jump(i)}>
              <i className="jls-line" aria-hidden>
                {i === s.k ? <i key={s.run} data-still={s.reduced || undefined} style={{ animationDuration: `${s.length}ms`, animationPlayState: s.playing ? 'running' : 'paused' } as CSSProperties} /> : null}
              </i>
              <b>
                {it.title}
                {it.tag ? <em>{it.tag}</em> : null}
              </b>
              <span>{it.line}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="jls-end">
        {s.reduced ? null : (
          <button type="button" className="jls-pause" onClick={s.toggle} aria-label={s.paused ? 'Play' : 'Pause'}>
            {s.paused ? <Play size={17} aria-hidden /> : <Pause size={17} aria-hidden />}
          </button>
        )}
        <div className="jls-moves">
          <PoweredByButton />
        </div>
      </div>
    </div>
  );
}
