/**
 * Says which section this is: a small tab on the edge of the page, made like
 * the containers beside it (Sky, 25 Dec 2026). On the left it reads up the
 * page, on the right down it. Decorative: the heading and the menu say the
 * same to a screen reader.
 */
export default function SideName({ name, side = 'left' }: { name: string; side?: 'left' | 'right' }) {
  return (
    <span className="jln-name" data-side={side} aria-hidden>
      <span className="jln-name-in">{name}</span>
    </span>
  );
}
