import type { Metadata } from "next";
import { Overview } from "@/components/overview";

export const metadata: Metadata = { title: "Live Markets" };

export default function MarketsPage() {
  return <Overview />;
}
