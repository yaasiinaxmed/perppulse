import { redirect } from "next/navigation";

/** The Liquidation Shield is the landing page now; old /shield links keep working. */
export default async function ShieldRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") qs.set(k, v);
  redirect(qs.size ? `/?${qs.toString()}` : "/");
}
