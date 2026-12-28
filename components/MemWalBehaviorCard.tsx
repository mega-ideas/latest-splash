'use client';

import { useEffect, useMemo, useState } from 'react';
import { BrainCircuit, CheckCircle2, LockKeyhole, Sparkles } from 'lucide-react';

import StatusBadge from '@/components/StatusBadge';
import { ZEKE_CARD } from '@/components/oxwal/ZekeDeskCards';
import { confidencePercent } from '@/lib/confidence';

/** `confidence`: how closely a recalled memory matched, 0..1; null for demo memories and placeholders. */
type Memory = { text: string; confidence: number | null; demo: boolean };

type LoadState = 'loading' | 'ready' | 'error';

/** The workspace's recalled habits, from GET /api/memwal/behaviors, de-duplicated. */
function useBehaviorMemories(): { memories: Memory[]; loadState: LoadState } {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');

  useEffect(() => {
    const controller = new AbortController();

    async function loadMemories() {
      try {
        const response = await fetch('/api/memwal/behaviors', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const contentType = response.headers.get('content-type') ?? '';
        if (!response.ok || !contentType.includes('application/json')) {
          throw new Error(`MemWal behaviors returned ${response.status} ${contentType || 'without a content type'}`);
        }
        const result = (await response.json()) as { memories?: Memory[] };
        setMemories(Array.isArray(result.memories) ? result.memories : []);
        setLoadState('ready');
      } catch (error) {
        if (controller.signal.aborted) return;
        console.warn('[memwal] behavior card unavailable:', error instanceof Error ? error.message : String(error));
        setMemories([]);
        setLoadState('error');
      }
    }

    void loadMemories();
    return () => controller.abort();
  }, []);

  const displayMemories = useMemo(() => {
    const seen = new Set<string>();
    return memories.filter((memory) => {
      const normalized = typeof memory.text === 'string' ? memory.text.trim().toLowerCase() : '';
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
  }, [memories]);

  return { memories: displayMemories, loadState };
}

/** What a card says when there is no memory to list: still loading, could not be read, or none yet. */
function emptyLine(loadState: LoadState, assistantName: string): string {
  if (loadState === 'loading') return 'Recalling behavior patterns...';
  if (loadState === 'error') return 'Behavior memory is temporarily unavailable.';
  return `Nothing yet. ${assistantName} remembers habits as you work, like what you call it and how a supplier is paid.`;
}

export default function MemWalBehaviorCard({
  compact = false,
  variant = 'default',
  assistantName = 'Zeke',
  onManage,
}: {
  compact?: boolean;
  /**
   * `zeke`: the side card "What Zeke remembers" on the Zeke page.
   * `zeke-table`: the same memories as the full table (design "zmem").
   */
  variant?: 'default' | 'zeke' | 'zeke-table';
  /** `zeke`, `zeke-table`: the assistant's current name, which an owner can change. */
  assistantName?: string;
  /** `zeke`: opens the full list. */
  onManage?: () => void;
}) {
  const { memories: displayMemories, loadState } = useBehaviorMemories();

  const memoryCards = displayMemories.length > 0
    ? displayMemories
    : [{
        text: loadState === 'error' ? 'Behavior memory is temporarily unavailable.' : 'Recalling behavior patterns...',
        confidence: null,
        demo: false,
      }];

  if (variant === 'zeke') {
    // Design "What Zeke remembers": the recalled habits, one per row.
    return (
      <section aria-labelledby="zeke-remembers" className={`${ZEKE_CARD} zk-side-card`}>
        <div className="zk-side-head">
          <h2 id="zeke-remembers" className="zk-side-title">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            What {assistantName} remembers
          </h2>
          {onManage && (
            <button type="button" onClick={onManage} className="zk-link focus-ring">
              Manage
            </button>
          )}
        </div>
        {displayMemories.length === 0 ? (
          <p className="zk-mem-empty" role={loadState === 'loading' ? 'status' : undefined}>
            {emptyLine(loadState, assistantName)}
          </p>
        ) : (
          <ul className="zk-mem-list">
            {displayMemories.map((memory) => (
              <li key={memory.text.trim().toLowerCase()} className="zk-mem-row">
                <b>{memory.text}</b>
                {confidencePercent(memory.confidence) !== null && (
                  <span>{confidencePercent(memory.confidence)}% memory match</span>
                )}
                {memory.demo && <span className="zk-pill zk-pill-gold zk-mem-sample">Sample</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="zk-mem-foot">Patterns only. No amounts, account numbers or KYC data.</p>
      </section>
    );
  }

  if (variant === 'zeke-table') {
    return (
      <div className="zk-table-wrap">
        <table className="zk-table">
          <caption className="sr-only">Habits {assistantName} has learned</caption>
          <thead>
            <tr>
              <th scope="col">Habit</th>
              <th scope="col">How closely it matched</th>
            </tr>
          </thead>
          <tbody>
            {displayMemories.length === 0 ? (
              <tr>
                <td colSpan={2} className="zk-table-empty" role={loadState === 'loading' ? 'status' : undefined}>
                  {emptyLine(loadState, assistantName)}
                </td>
              </tr>
            ) : (
              displayMemories.map((memory) => (
                <tr key={memory.text.trim().toLowerCase()}>
                  <th scope="row">{memory.text}</th>
                  <td>
                    {confidencePercent(memory.confidence) !== null && (
                      <span>{confidencePercent(memory.confidence)}% memory match</span>
                    )}
                    {memory.demo && <span className="zk-pill zk-pill-gold">Sample</span>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="dash-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-xl bg-primary/10 p-2 text-foreground"><BrainCircuit className="h-5 w-5" /></span>
          <div>
            <h2 className="font-bold text-foreground">MemWal behavior memory</h2>
            <p className="mt-1 text-[13px] text-foreground/90">Safe operating patterns that sharpen suggestions.</p>
          </div>
        </div>
        {displayMemories.some((memory) => memory.demo) && <StatusBadge status="demo" />}
      </div>
      <div className={`mt-4 grid gap-2 ${compact ? '' : 'sm:grid-cols-3'}`}>
        {memoryCards.map((memory) => (
          <div key={memory.text.trim().toLowerCase()} className="rounded-xl bg-muted/55 p-3">
            <div className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-foreground" /><strong className="text-sm">{memory.text}</strong></div>
            {confidencePercent(memory.confidence) !== null && <div className="mt-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-[#1F4452]">{confidencePercent(memory.confidence)}% memory match</div>}
          </div>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-2 text-[13px] font-semibold text-foreground/90"><LockKeyhole className="h-3.5 w-3.5" /> Behavioral text only. No amounts, accounts, or KYC data.</p>
    </section>
  );
}
