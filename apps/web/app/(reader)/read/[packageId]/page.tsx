import type { Metadata } from "next";
import { AddressedReader } from "@/components/addressed";

interface Props {
  readonly params: Promise<{ packageId: string }>;
}

export const metadata: Metadata = { title: "Reader" };

export default async function ReaderPage({ params }: Props) {
  const { packageId } = await params;
  return <AddressedReader packageId={decodeURIComponent(packageId)} />;
}
