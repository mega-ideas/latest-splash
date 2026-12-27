'use client';

import { ArrowLeft, ArrowRight, CalendarCheck, Globe, Info, Landmark } from 'lucide-react';

import {
  COUNTRY_RULES,
  COUNTRY_RULES_LEFT_OUT,
  COUNTRY_RULES_REVIEWED,
  type CountryRuleStatus,
} from '@/components/oxwal/zeke-country-rules';
import { cn } from '@/lib/utils';

/**
 * Country rules on the Zeke page (design: Dashboard-Zeke, "zrules"): a peach
 * card in the side column and the full table in the main column. The rules
 * are content from the handoff research (zeke-country-rules.ts), not a live
 * check, so the card says when they were reviewed instead of claiming a
 * daily run.
 */

const STATUS_TONE: Record<CountryRuleStatus, string> = {
  'Q1 2027': 'zk-pill-gold',
  Coming: 'zk-pill-info',
  Later: 'zk-pill-off',
};

export function ZekeRulesCard({ onOpen }: { onOpen: () => void }) {
  return (
    <section aria-labelledby="zeke-rules-card" className="zk-rules-card">
      <h2 id="zeke-rules-card" className="zk-rules-card-title">
        <Globe className="h-4 w-4" aria-hidden="true" />
        Country rules
      </h2>
      <p className="zk-rules-card-text">What each country asks to travel with a payment, before bank payouts open there.</p>
      <p className="zk-rules-card-status">
        <CalendarCheck className="h-4 w-4" aria-hidden="true" />
        Reviewed {COUNTRY_RULES_REVIEWED}
      </p>
      <ul className="zk-rules-chips" aria-label="Countries covered">
        {COUNTRY_RULES.map((rule) => (
          <li key={rule.code} className="zk-rules-chip" title={rule.country}>
            <span aria-hidden="true">{rule.code}</span>
            <span className="sr-only">{rule.country}</span>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onOpen} className="zk-rules-open focus-ring">
        See the rules
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </section>
  );
}

export function ZekeRulesView({ assistantName, onBack }: { assistantName: string; onBack: () => void }) {
  return (
    <section aria-labelledby="zeke-rules-title" className="zk-card zk-view">
      <button type="button" onClick={onBack} className="zk-back focus-ring">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {assistantName}
      </button>
      <div className="zk-view-head">
        <h2 id="zeke-rules-title">What each country asks for</h2>
        <p>The travel rule asks payment firms to pass on who is paying and who is paid. Here is what each country asks for.</p>
      </div>

      <div className="zk-table-wrap">
        <table className="zk-table">
          <thead>
            <tr>
              <th scope="col">Country and when</th>
              <th scope="col">What the rule asks</th>
              <th scope="col">Bank payouts</th>
            </tr>
          </thead>
          <tbody>
            {COUNTRY_RULES.map((rule) => (
              <tr key={rule.code}>
                <th scope="row">
                  <span className="zk-country">
                    <span className="zk-country-code" aria-hidden="true">{rule.code}</span>
                    {rule.country}
                  </span>
                  {/* When the rule applies sits under the country: a fourth column did not fit beside the side cards at 1440. */}
                  <span className="zk-when">{rule.when}</span>
                </th>
                <td className="zk-rule">{rule.rule}</td>
                <td>
                  <span className={cn('zk-pill', STATUS_TONE[rule.status])}>{rule.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="zk-note">
        <span className="zk-note-mark" aria-hidden="true">
          <Landmark className="h-[18px] w-[18px]" />
        </span>
        <span className="zk-note-body">
          <b>Before bank payouts open</b>
          <span>
            Bank payouts open in the Philippines and Indonesia in Q1 2027. The other countries save a recipient only for now.
            The rule text here is reviewed with our compliance partner before any of them opens.
          </span>
        </span>
      </div>

      <details className="zk-sources">
        <summary className="focus-ring">Where each rule comes from</summary>
        <ul>
          {COUNTRY_RULES.map((rule) => (
            <li key={rule.code}>
              <b>{rule.country}:</b> {rule.source}
            </li>
          ))}
        </ul>
      </details>

      <p className="zk-footnote">
        <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {COUNTRY_RULES_LEFT_OUT} Rules here were last reviewed on {COUNTRY_RULES_REVIEWED}.
        </span>
      </p>
    </section>
  );
}
