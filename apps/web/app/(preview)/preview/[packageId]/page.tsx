import { AddressedReader } from "@/components/addressed";
import type { Metadata } from "next";

interface Props {
  readonly params: Promise<{ packageId: string }>;
}

export const metadata: Metadata = { title: "Studio preview" };

export default async function PreviewPage({ params }: Props) {
  const { packageId } = await params;
  return (
    <AddressedReader packageId={decodeURIComponent(packageId)} mode="preview" />
  );
}
