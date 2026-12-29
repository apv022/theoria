import { extractArchiveFile } from "@theoria/mcf-browser";
import { NextResponse } from "next/server";
import { serverPlatformClient } from "../../../../../../../lib/platform/server";

const types: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ slug: string; version: string }> },
) {
  try {
    const { slug, version } = await params;
    const platform = await serverPlatformClient();
    const release = await platform.repository.getVersion(slug, version);
    const cover = release?.version.manifestSummary.cover;
    if (!release || typeof cover !== "string")
      return new NextResponse(null, { status: 404 });
    const contentType =
      types[cover.slice(cover.lastIndexOf(".")).toLowerCase()];
    if (!contentType) return new NextResponse(null, { status: 415 });
    const source = await platform.repository.downloadSource(slug, version);
    const picture = extractArchiveFile(
      new Uint8Array(await source.arrayBuffer()),
      cover,
    );
    if (!picture) return new NextResponse(null, { status: 404 });
    return new NextResponse(picture.slice(), {
      headers: {
        // Only a public cover may stay in shared caches, and not for long: a repository can be
        // deleted or made private later. Nobody else may get a private one from a cache.
        "Cache-Control":
          release.package.visibility === "public"
            ? "public, max-age=3600"
            : "private, no-store",
        "Content-Type": contentType,
        // An SVG opened by its address is a page of this site. It may draw, and nothing else.
        "Content-Security-Policy":
          "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
