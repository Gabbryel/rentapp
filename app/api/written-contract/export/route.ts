import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { WrittenContractDraftSchema } from "@/lib/schemas/written-contract";
import { renderWrittenContractDocx } from "@/lib/written-contract-docx";

export const runtime = "nodejs";

function filenameFor(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  return `${slug || "contract-scris"}.docx`;
}

export async function POST(request: Request) {
  try {
    const payload = await request.json().catch(() => null);
    const documentPayload =
      payload && typeof payload === "object" && "document" in payload
        ? (payload as { document?: unknown }).document
        : payload;
    const document = WrittenContractDraftSchema.parse(documentPayload);
    const bytes = await renderWrittenContractDocx(document);
    const filename = filenameFor(document.title);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json({ error: "Date invalide pentru exportul contractului scris." }, { status: 400 });
    }
    console.error("Nu am putut exporta contractul scris în Word", error);
    return NextResponse.json({ error: "Nu am putut exporta contractul în Word." }, { status: 500 });
  }
}
