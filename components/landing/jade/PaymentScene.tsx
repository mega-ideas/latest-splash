import { at, Box, Drum, INK, IsoDefs, move, on, Patch, Tick, TONE, WHITE } from './iso';

type Props = {
  /** 0 prepare, 1 review, 2 approve, 3 settle, 4 reconcile */
  step: number;
  amount: string;
  no: string;
  payee: string;
  owners: readonly { initials: string }[];
  /** How many of them have approved, and whether that is enough. */
  have: number;
  ready: boolean;
};

const Z = 22; // the top of the ground
/** Where the view is centred for each step: along the road, and how high. */
const FOCUS = [16, 248, 528, 800, 1010];
const HIGH = [88, 72, 58, 62, 80];
const COIN = [30, 232, 556, 838, 838];
const SCALE = 0.98;

/**
 * The sample payment as one place, drawn in code: a road from the bill, through
 * the check and the owners' gate, over the water to the payee, and on to the
 * records. The view follows the payment from step to step; the gate lifts only
 * when enough owners have approved. Decorative: the ticket beside it says it all.
 */
export default function PaymentScene({ step, amount, no, payee, owners, have, ready }: Props) {
  const [fx, fy] = at(FOCUS[step], -26, HIGH[step]);
  const text = { fill: INK, fontWeight: 800, fontFamily: 'inherit' };
  const spots = owners.length === 2 ? [396, 474] : [438];
  return (
    <svg className="jlt-place" viewBox="0 0 640 270" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <IsoDefs />
      <g className="jlt-cam" style={{ transform: `translate(${(320 - fx * SCALE).toFixed(1)}px, ${(135 - fy * SCALE).toFixed(1)}px) scale(${SCALE})` }}>
        {/* The ground: your side, the water, their side */}
        <Patch x={-150} y={-160} z={-26} w={1330} d={262} fill={INK} opacity={0.16} />
        <Box x={655} y={-150} w={95} d={232} h={7} tone={TONE.water} />
        {[-120, -84, -48, 76].map((y) => (
          <path key={y} d={`M${at(684, y, 7).map((v) => v.toFixed(1)).join(' ')}l16 9`} stroke={WHITE} strokeWidth="2.5" strokeLinecap="round" />
        ))}
        <Box x={-150} y={-150} w={822} d={232} h={Z} />
        <Box x={742} y={-150} w={438} d={232} h={Z} />
        <Patch x={-150} y={10} z={Z} w={822} d={48} fill={TONE.teal[1]} />
        <Patch x={742} y={10} z={Z} w={438} d={48} fill={TONE.teal[1]} />
        <Box x={664} y={8} z={Z - 5} w={86} d={52} h={7} tone={TONE.paper} />
        <Box x={664} y={4} z={Z + 2} w={86} d={5} h={12} tone={TONE.teal} />
        <path d={`M${at(-150, 34, Z).join(' ')}L${at(660, 34, Z).join(' ')}M${at(752, 34, Z).join(' ')}L${at(1180, 34, Z).join(' ')}`} stroke={TONE.mint[1]} strokeWidth="2.5" strokeDasharray="10 9" fill="none" />

        {/* The bill, standing on its printer */}
        <Patch x={-60} y={-92} z={Z} w={150} d={62} fill={INK} opacity={0.14} />
        <Box x={-74} y={-92} z={Z} w={140} d={54} h={26} tone={TONE.teal} />
        <g transform={on.left(-74, -38, Z + 26)}>
          <circle cx="118" cy="13" r="4.5" fill={TONE.mint[1]} stroke={INK} strokeWidth="1.2" />
          <rect x="12" y="10" width="44" height="6" rx="3" fill={INK} fillOpacity=".5" />
        </g>
        <g className="jlt-bill">
          <Box x={-58} y={-68} z={Z + 26} w={108} d={7} h={122} />
          <g transform={on.left(-58, -61, Z + 148)}>
            <text x="10" y="20" fontSize="10.5" {...text}>INVOICE</text>
            <text x="10" y="33" fontSize="9.5" {...text} fontWeight={600}>{no}</text>
            {[44, 54, 64].map((y, k) => (
              <rect key={y} x="10" y={y} width={[88, 70, 80][k]} height="4" rx="2" fill={INK} fillOpacity=".2" />
            ))}
            <text x="10" y="98" fontSize="21" letterSpacing="-.8" {...text}>{amount.replace('.00', '')}</text>
            <text x="10" y="111" fontSize="9" {...text} fontWeight={700}>USDC</text>
          </g>
        </g>

        {/* The check: a gate the payment passes, and the three numbers it reads out */}
        <Patch x={190} y={-84} z={Z} w={136} d={34} fill={INK} opacity={0.14} />
        <Box x={180} y={-84} z={Z} w={124} d={9} h={92} tone={TONE.peach} />
        <g transform={on.left(180, -75, Z + 92)}>
          <rect x="8" y="8" width="108" height="76" rx="6" fill={WHITE} stroke={INK} strokeWidth="1.2" />
          {[24, 46, 68].map((y, k) => (
            <g key={y}>
              <rect x="18" y={y - 3} width={[52, 40, 58][k]} height="6" rx="3" fill={INK} fillOpacity=".22" />
              <g className="jlt-pop" data-shown={step > 0 || undefined} style={{ transitionDelay: `${0.5 + k * 0.09}s` }}>
                <Tick x={102} y={y} r={7.5} />
              </g>
            </g>
          ))}
        </g>
        <Box x={262} y={-6} z={Z} w={13} d={13} h={92} tone={TONE.teal} />

        {/* The owners: one stand each, with a button that goes down when they approve */}
        {owners.length === 0 ? (
          <>
            <Patch x={412} y={-88} z={Z} w={112} d={32} fill={INK} opacity={0.14} />
            <Box x={400} y={-88} z={Z} w={100} d={9} h={96} />
            <g transform={on.left(400, -79, Z + 96)}>
              <text x="12" y="22" fontSize="12" {...text}>Your rule</text>
              {[34, 45, 56].map((y, k) => (
                <rect key={y} x="12" y={y} width={[74, 60, 68][k]} height="4" rx="2" fill={INK} fillOpacity=".2" />
              ))}
              <Tick x={78} y={78} r={10} />
            </g>
          </>
        ) : (
          owners.map((o, k) => (
            <g key={o.initials}>
              <Patch x={spots[k] - 14} y={-86} z={Z} w={62} d={46} fill={INK} opacity={0.14} />
              <Box x={spots[k] - 24} y={-86} z={Z} w={48} d={46} h={58} tone={TONE.teal} />
              <g transform={on.left(spots[k] - 24, -40, Z + 58)}>
                <text x="24" y="36" fontSize="19" textAnchor="middle" {...text} fill={WHITE}>{o.initials}</text>
              </g>
              <Drum x={spots[k]} y={-63} z={Z + 58} r={17} h={4} tone={TONE.paper} />
              <g className="jlt-key" data-on={k < have || undefined}>
                <Drum x={spots[k]} y={-63} z={Z + 62} r={12.5} h={13} tone={k < have ? TONE.mint : TONE.gold} />
              </g>
            </g>
          ))
        )}
        <Box x={612} y={-8} z={Z} w={14} d={14} h={70} tone={TONE.teal} />

        {/* The payee: the lights come on when the money is there */}
        <Patch x={790} y={-118} z={Z} w={140} d={76} fill={INK} opacity={0.14} />
        <Box x={778} y={-118} z={Z} w={124} d={76} h={84} />
        <Box x={771} y={-125} z={Z + 84} w={138} d={90} h={10} tone={TONE.teal} />
        <g transform={on.left(778, -42, Z + 84)}>
          <rect x="12" y="13" width="54" height="25" rx="5" fill={TONE.teal[1]} stroke={INK} strokeWidth="1.2" />
          <text x="39" y="31" fontSize="16" textAnchor="middle" {...text} fill={WHITE}>{payee}</text>
          <rect x="78" y="34" width="32" height="50" rx="3" fill={TONE.peach[1]} stroke={INK} strokeWidth="1.2" />
          <circle cx="103" cy="61" r="2.4" fill={INK} />
          <rect className="jlt-light" data-on={step > 2 || undefined} x="12" y="50" width="54" height="22" rx="3" stroke={INK} strokeWidth="1.2" />
        </g>
        <g transform={on.right(902, -42, Z + 84)}>
          {[12, 42].map((x) => (
            <rect key={x} className="jlt-light" data-on={step > 2 || undefined} x={x} y="24" width="20" height="28" rx="3" stroke={INK} strokeWidth="1.2" />
          ))}
        </g>

        {/* The records: a drawer opens and the receipt goes in */}
        <Patch x={1002} y={-120} z={Z} w={118} d={76} fill={INK} opacity={0.14} />
        <Box x={986} y={-120} z={Z} w={100} d={76} h={128} tone={TONE.teal} />
        <g transform={on.left(986, -44, Z + 128)}>
          {[10, 88].map((y) => (
            <g key={y}>
              <rect x="9" y={y} width="82" height="30" rx="3" fill={TONE.teal[0]} stroke={INK} strokeWidth="1.2" />
              <rect x="38" y={y + 12} width="24" height="6" rx="3" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.2" />
            </g>
          ))}
          <rect x="9" y="49" width="82" height="30" rx="3" fill={INK} />
        </g>
        <g className="jlt-drawer-in" data-open={step > 3 || undefined}>
          <Box x={996} y={-44} z={Z + 50} w={80} d={36} h={24} tone={[INK, TONE.teal[1], TONE.teal[2]]} />
          <g className="jlt-receipt">
            <Box x={1006} y={-24} z={Z + 54} w={60} d={3} h={62} />
            <g transform={on.left(1006, -21, Z + 116)}>
              <rect x="8" y="9" width="32" height="5" rx="2.5" fill={INK} fillOpacity=".55" />
              <rect x="8" y="19" width="24" height="4" rx="2" fill={INK} fillOpacity=".22" />
              <Tick x={48} y={17} r={7} />
            </g>
          </g>
        </g>
        <g className="jlt-drawer" style={{ transform: step > 3 ? move(0, 36) : 'none' }}>
          <Box x={994} y={-44} z={Z + 48} w={84} d={5} h={32} tone={[TONE.mint[0], TONE.teal[0], TONE.teal[2]]} />
          <g transform={on.left(994, -39, Z + 80)}>
            <rect x="30" y="13" width="24" height="6" rx="3" fill={TONE.gold[1]} stroke={INK} strokeWidth="1.2" />
          </g>
        </g>

        {/* The money */}
        <g className="jlt-money" style={{ transform: move(COIN[step], 0) }}>
          <Patch x={-14} y={22} z={Z} w={36} d={26} fill={INK} opacity={0.3} />
          <Drum x={0} y={34} z={Z} r={17} h={7} />
          <Drum x={0} y={34} z={Z + 7} r={17} h={7} />
          <g transform={on.top(0, 34, Z + 14)}>
            <circle r="12.5" fill="none" stroke={INK} strokeWidth="1.2" />
            <text y="6.5" fontSize="18" textAnchor="middle" {...text}>$</text>
          </g>
        </g>

        {/* In front of the road */}
        <Box x={262} y={62} z={Z} w={13} d={13} h={92} tone={TONE.teal} />
        <Box x={256} y={-12} z={Z + 92} w={25} d={93} h={14} tone={TONE.gold} />
        <Box x={664} y={59} z={Z + 2} w={86} d={5} h={12} tone={TONE.teal} />
        <g className="jlt-bar" style={{ transform: ready && step > 1 ? move(0, 0, 38) : 'none' }}>
          <Box x={615} y={6} z={Z + 18} w={8} d={56} h={12} tone={ready && step > 1 ? TONE.mint : TONE.peach} />
        </g>
        <Box x={612} y={62} z={Z} w={14} d={14} h={70} tone={TONE.teal} />
        <Box x={607} y={-13} z={Z + 70} w={24} d={94} h={9} tone={TONE.paper} />
      </g>
    </svg>
  );
}
