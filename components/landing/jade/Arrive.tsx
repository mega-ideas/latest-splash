'use client';

import { useRef, type ReactNode } from 'react';

import { useArrive, useNear } from './useNow';

/** A section that knows when it is reached: data-in is there from that moment, and data-wait while it is still below the window. How it comes in is in styles/jade-arrive.css. */
export function Arrive({ as: Tag = 'section', children, ...rest }: { as?: 'section' | 'footer'; id?: string; className?: string; 'aria-labelledby'?: string; children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const here = useArrive(root);
  return (
    <Tag ref={root} data-in={here || undefined} data-wait={here === false || undefined} {...rest}>
      {children}
    </Tag>
  );
}

/** Draws what is in it only when it is about to be seen. Its box keeps its place, so nothing on the page moves. */
export function Near({ className, children }: { className: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const near = useNear(root);
  return (
    <div ref={root} className={className} aria-hidden>
      {near ? children : null}
    </div>
  );
}
