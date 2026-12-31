import type { Metadata } from "next";
import { AddressedReader } from "@/components/addressed";

interface Props {
  readonly params: Promise<{ packageId: string; lessonId: string }>;
}

export const metadata: Metadata = { title: "Reader" };

export default async function LessonPage({ params }: Props) {
  const { packageId, lessonId } = await params;
  return (
    <AddressedReader
      packageId={decodeURIComponent(packageId)}
      lessonId={decodeURIComponent(lessonId)}
    />
  );
}
