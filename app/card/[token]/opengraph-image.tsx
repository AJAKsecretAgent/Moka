// The card as an image, so a shared link unfurls in iMessage as the card itself.

import { ImageResponse } from "next/og";
import { cardView, userIdFromCardToken } from "@/lib/card";
import { getStore } from "@/lib/db";

export const alt = "Moka card";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#0c0b0a";
const CREAM = "#f8dcb0";
const MUTED = "#8c7d6b";
const ORANGE = "#ff6a13";

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const id = userIdFromCardToken((await params).token);
  const user = id ? await getStore().getUser(id).catch(() => null) : null;
  const card = user ? cardView(user) : null;
  const who = card?.name ?? `A Moka ${card?.kind.toLowerCase() ?? "builder"}`;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: BG, padding: "64px 72px", color: CREAM }}>
        <div style={{ display: "flex", alignItems: "center", fontSize: 28, color: ORANGE, letterSpacing: 2 }}>MOKA CARD</div>
        <div style={{ display: "flex", marginTop: 36, fontSize: 32, color: MUTED }}>
          {`${who} · ${card?.kind ?? "Builder"}${card?.city ? ` · ${card.city}` : ""}`}
        </div>
        <div style={{ display: "flex", marginTop: 12, fontSize: 84, fontWeight: 700, lineHeight: 1.05 }}>
          {card?.archetype ?? "No vibe check yet"}
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", gap: 14 }}>
          {(card?.bars ?? []).map((bar) => (
            <div key={bar.left} style={{ display: "flex", alignItems: "center", fontSize: 22 }}>
              <div style={{ display: "flex", width: 300, color: bar.value === 0 ? CREAM : MUTED }}>{bar.left}</div>
              <div style={{ display: "flex", position: "relative", width: 360, height: 6, background: "#2a2522", borderRadius: 3, margin: "0 24px" }}>
                {bar.value !== null && (
                  <div
                    style={{
                      position: "absolute",
                      top: -7,
                      left: bar.value === 0 ? -10 : 340,
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      background: ORANGE,
                    }}
                  />
                )}
              </div>
              <div style={{ display: "flex", color: bar.value === 1 ? CREAM : MUTED }}>{bar.right}</div>
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
