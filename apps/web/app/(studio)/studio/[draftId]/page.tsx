import { AddressedDraft } from "@/components/addressed";
import type { Metadata } from "next";

interface Props {
  readonly params: Promise<{ draftId: string }>;
}
export const metadata: Metadata = { title: "Draft workspace" };

export default async function DraftPage({ params }: Props) {
  const { draftId } = await params;
  return <AddressedDraft draftId={draftId} />;
}
