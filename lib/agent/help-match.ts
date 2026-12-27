/**
 * Which answer on the help sheet (content/help.ts) a message is asking for.
 * Pure and deterministic. It serves Zeke when no model answers, and tells him
 * which messages are questions about Splashz, so none of them is turned away
 * as off topic.
 *
 * It answers questions, never instructions: "pay Acme 500" is not a question
 * about how paying works.
 */
import { HELP, type HelpEntry } from '../../content/help.ts';

/** A message longer than this is pasted material (an invoice, a challenge), not a question. */
export const HELP_QUESTION_MAX_CHARS = 400;

const fold = (text: string) => text.normalize('NFKC').replace(/[\u2018\u2019]/g, "'").toLowerCase().trim();

/** Letters and digits only, the brand taken out: how two wordings are compared. */
const bare = (text: string) => fold(text).replace(/splashz?/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

const EXACT = new Map<string, HelpEntry>();
for (const entry of HELP) {
  for (const wordings of Object.values(entry.q)) {
    for (const wording of wordings) if (!EXACT.has(bare(wording))) EXACT.set(bare(wording), entry);
  }
}

const ASKS = /^(any|how|what|whats|what's|why|when|where|which|who|is|are|am|does|do|did|can|could|will|would|should|may|if|i |i'm|my |we |our |talk|contact|help|stop|bagaimana|macam|apa|adakah|boleh|kenapa|bila|di ?mana|berapa|siapa|apakah|bisakah|bolehkah|bisa|kapan|mengapa|perlu|ada |saya|kalau|jika)/;
const ASKS_CHINESE = /[吗么？]|怎|如何|哪|谁|为什么|是否|多少|多久|能|可以|需要|了|客服|人工|支持|我/;
const HAN = /\p{Script=Han}/u;

/** How a question opens when it asks how something works, so a money verb in it is not an instruction. */
const ASKS_HOW = /^(how|what|why|when|where|which|who|is|are|does|do|can i|could i|should i|will|bagaimana|macam|apa|adakah|boleh|kenapa|bila|berapa|siapa|apakah|bisakah|bolehkah|bisa|kapan|mengapa)/;

/** Whether the message reads as a question (or a plain statement of a problem), not an instruction. */
export function isAsking(message: string): boolean {
  const text = fold(message);
  if (HAN.test(text)) return ASKS_CHINESE.test(text) || text.length <= 20;
  return /\?\s*$/.test(text) || ASKS.test(text) || text.split(/\s+/).length <= 4;
}

/**
 * The entry a message asks for, or null. `moneyMoving` is Zeke's own reading
 * of the message (classifyZekeIntent): an instruction to move money is never
 * answered from the sheet unless it opens as a question about how.
 */
export function matchHelp(message: string, { moneyMoving = false }: { moneyMoving?: boolean } = {}): HelpEntry | null {
  const text = fold(message);
  if (!text || text.length > HELP_QUESTION_MAX_CHARS) return null;
  const exact = EXACT.get(bare(message));
  if (exact) return exact;
  if (!isAsking(message)) return null;
  if (moneyMoving && !ASKS_HOW.test(text) && !HAN.test(text)) return null;
  return HELP.find((entry) => entry.keys.some((key) => key.test(text))) ?? null;
}
