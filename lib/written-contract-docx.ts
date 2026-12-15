import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  type IRunOptions,
} from "docx";
import {
  WrittenContractDraftSchema,
  type WrittenContractDraft,
} from "@/lib/schemas/written-contract";

type TextToken = { text: string; bold: boolean; break?: boolean };

function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
    hellip: "…", ndash: "–", mdash: "—", laquo: "«", raquo: "»",
    icirc: "î", Icirc: "Î", acirc: "â", Acirc: "Â", abreve: "ă",
    Abreve: "Ă", scedil: "ș", Scedil: "Ș", tcedil: "ț", Tcedil: "Ț",
  };
  return value.replace(/&(#x?[\da-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x";
      const parsed = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isNaN(parsed) ? match : String.fromCodePoint(parsed);
    }
    return named[entity] ?? named[entity.toLowerCase()] ?? match;
  });
}

function classify(text: string): "heading" | "subheading" | "list" | "body" {
  const trimmed = text.trim();
  if (/^•/.test(trimmed)) return "list";
  if (/^CAP\.?\s*\d+/i.test(trimmed)) return "heading";
  if (/^(Art\.|ART\.|\d+([.)]|\s))/i.test(trimmed)) return "subheading";
  if (trimmed.length <= 90 && trimmed === trimmed.toLocaleUpperCase("ro-RO")) {
    return "heading";
  }
  return "body";
}

function parseBody(html: string): Array<{ tokens: TextToken[]; kind: ReturnType<typeof classify> }> {
  const fragments = html.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) ?? [html];
  return fragments.flatMap((fragment) => {
    const inner = fragment
      .replace(/^<p\b[^>]*>/i, "")
      .replace(/<\/p>$/i, "")
      .replace(/<b\b([^>]*)>/gi, "<strong$1>")
      .replace(/<\/b>/gi, "</strong>")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n• ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<\/(?:div|ul|ol)>/gi, "\n")
      .replace(/<[^>]+>/g, (tag) => (/^<strong\b/i.test(tag) || /^<\/strong/i.test(tag) ? tag : ""));
    const tokens: TextToken[] = [];
    const marker = /(<strong\b[^>]*>|<\/strong>|\n)/gi;
    let bold = false;
    let cursor = 0;
    const append = (raw: string) => {
      const text = decodeEntities(raw.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
      if (text) tokens.push({ text, bold });
    };
    let match: RegExpExecArray | null;
    while ((match = marker.exec(inner)) !== null) {
      append(inner.slice(cursor, match.index));
      if (match[0] === "\n") tokens.push({ text: "", bold: false, break: true });
      else bold = /^<strong/i.test(match[0]);
      cursor = marker.lastIndex;
    }
    append(inner.slice(cursor));
    while (tokens[0]?.break) tokens.shift();
    while (tokens.at(-1)?.break) tokens.pop();
    const visible = tokens.filter((token) => !token.break).map((token) => token.text).join("").trim();
    if (!visible) return [];
    return [{ tokens, kind: classify(visible) }];
  });
}

function bodyParagraph(
  tokens: TextToken[],
  kind: "heading" | "subheading" | "list" | "body",
): Paragraph {
  const heading = kind === "heading";
  const runs: TextRun[] = [];
  let firstTextToken = true;
  for (const token of tokens) {
    if (token.break) {
      runs.push(new TextRun({ break: 1 }));
      continue;
    }
    const options: IRunOptions = {
      text: token.text,
      bold: token.bold || heading || (kind === "subheading" && firstTextToken),
      font: "Arial",
      size: heading ? 28 : 24,
    };
    runs.push(new TextRun(options));
    firstTextToken = false;
  }
  return new Paragraph({
    children: runs,
    heading: heading ? HeadingLevel.HEADING_1 : undefined,
    spacing: { before: heading ? 320 : kind === "subheading" ? 200 : 0, after: heading ? 140 : 100, line: 360 },
    keepNext: heading || kind === "subheading",
    indent: kind === "list" ? { left: 360 } : undefined,
  });
}

export async function renderWrittenContractDocx(draft: WrittenContractDraft): Promise<Buffer> {
  const document = WrittenContractDraftSchema.parse(draft);
  const children: Paragraph[] = [
    new Paragraph({
      children: [new TextRun({ text: document.title.trim() || "Contract scris", bold: true, font: "Arial", size: 36 })],
      alignment: "center",
      spacing: { after: 120 },
    }),
  ];
  if (document.subtitle?.trim()) {
    children.push(new Paragraph({
      children: [new TextRun({ text: document.subtitle.trim(), font: "Arial", size: 26 })],
      alignment: "center",
      spacing: { after: 120 },
    }));
  }
  const info: string[] = [];
  if (document.documentNumber?.trim()) info.push(`Nr. ${document.documentNumber.trim()}`);
  if (document.documentDate?.trim()) info.push(`Data ${document.documentDate.trim()}`);
  if (info.length) children.push(new Paragraph({
    children: [new TextRun({ text: info.join(" • "), font: "Arial", size: 22 })],
    alignment: "center",
    spacing: { after: 240 },
  }));
  children.push(new Paragraph({
    border: { bottom: { color: "B8B8B8", space: 1, style: "single", size: 4 } },
    spacing: { after: 200 },
  }));
  children.push(...parseBody(document.body).map(({ tokens, kind }) => bodyParagraph(tokens, kind)));

  const doc = new Document({
    creator: "Rentapp",
    title: document.title.trim() || "Contract scris",
    subject: "Contract de închiriere",
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 } } },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}
