"use client";

import { useEffect, useState } from "react";
import { ReaderExperience, ReaderLoading } from "./reader-experience";
import { StudioDraftWorkspace } from "./studio-draft-workspace";

/** Without a network the service worker shows the page made for this id, whatever the address is. */
const OFFLINE = "offline";

/** The ids in the address bar: undefined until they are known. */
function useAddress(
  first: string,
  second?: string,
): readonly [string, string | undefined] | undefined {
  const [address, setAddress] =
    useState<readonly [string, string | undefined]>();
  useEffect(() => {
    const [, , id = "", rest] = location.pathname.split("/");
    setAddress([decodeURIComponent(id), rest && decodeURIComponent(rest)]);
  }, []);
  return first === OFFLINE ? address : [first, second];
}

export function AddressedReader({
  packageId,
  lessonId,
  mode = "reader",
}: {
  readonly packageId: string;
  readonly lessonId?: string;
  readonly mode?: "reader" | "preview";
}) {
  const address = useAddress(packageId, lessonId);
  if (!address) return <ReaderLoading />;
  return (
    <ReaderExperience
      key={address[0]}
      packageId={address[0]}
      {...(address[1] ? { lessonId: address[1] } : {})}
      mode={mode}
    />
  );
}

export function AddressedDraft({ draftId }: { readonly draftId: string }) {
  const address = useAddress(draftId);
  if (!address) return <ReaderLoading />;
  return <StudioDraftWorkspace key={address[0]} draftId={address[0]} />;
}
