"use client";

/** 「看一个接好的例子」(ADR-095):先走哪一处由玩家定,有一处要靠前面的选择才打得开 */
import { IslandIcon } from "@/components/icons";
import { Modal } from "@/components/modal";

const BOX = { w: 104, h: 40 };
const STOPS: ReadonlyArray<{ id: string; title: string; x: number; y: number; lock?: string }> = [
  { id: "a", title: "登船", x: 8, y: 92 },
  { id: "b", title: "海底森林", x: 164, y: 20 },
  { id: "c", title: "沉船", x: 304, y: 20 },
  { id: "d", title: "采珠场", x: 234, y: 92 },
  { id: "f", title: "船长的图书室", x: 234, y: 172, lock: "要信任 ≥ 2" },
  { id: "e", title: "海底古城", x: 460, y: 92 },
];
const LINKS = ["ab", "bc", "ce", "ad", "de", "af", "fe"];

export function RouteExample({ onClose }: { onClose: () => void }) {
  const at = (id: string) => STOPS.find((s) => s.id === id)!;
  return (
    <Modal title="一次海底航行" width={640} onClose={onClose}>
      <svg className="route-example" viewBox="0 0 572 226" role="img" aria-label="登船以后可以去海底森林、采珠场，或船长的图书室；森林走完能去沉船；沉船、采珠场、图书室走完任意一处，就能去海底古城">
        <defs>
          <marker id="route-example-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1l6 3-6 3" />
          </marker>
        </defs>
        {LINKS.map((l) => {
          const [from, to] = [at(l[0]!), at(l[1]!)];
          const [x1, y1, x2, y2] = [from.x + BOX.w, from.y + BOX.h / 2, to.x - 2, to.y + BOX.h / 2];
          const bend = Math.max(18, (x2 - x1) / 2);
          return <path key={l} className="link" d={`M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`} markerEnd="url(#route-example-arrow)" />;
        })}
        {STOPS.map((s) => (
          <g key={s.id}>
            <rect x={s.x} y={s.y} width={BOX.w} height={BOX.h} rx={10} className={s.lock ? "lock" : undefined} />
            <text x={s.x + BOX.w / 2} y={s.y + BOX.h / 2 + 4.5} textAnchor="middle">
              {s.title}
            </text>
            {s.lock && (
              <text x={s.x + BOX.w / 2} y={s.y - 6} textAnchor="middle" className="note">
                {s.lock}
              </text>
            )}
          </g>
        ))}
      </svg>
      <ul className="route-ticks">
        {["登船以后有三处可去，先去哪一处由玩家定。", "图书室要船长信任你才开，信任从前面的选项里攒。", "走完任意一处就能去古城；去了古城，没去的那几处就错过了。"].map((t) => (
          <li key={t}>
            <IslandIcon name="check" size={16} />
            {t}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
