import { redirect } from "next/navigation";
import { ShieldConsole } from "@/components/shield-console";

/**
 * Landing page: the Autonomous Liquidation Shield.
 * Old `/?market=…` deep links (Blinks, hedge links) still open the Pre-Trade Calculator.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  if (typeof sp.market === "string") {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string") qs.set(k, v);
    redirect(`/risk?${qs.toString()}`);
  }
  return <ShieldConsole initialOwner={typeof sp.owner === "string" ? sp.owner : null} initialPosition={typeof sp.position === "string" ? sp.position : null} />;
}
