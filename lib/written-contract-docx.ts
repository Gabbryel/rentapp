import {
  Document,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import {
  WrittenContractDraftSchema,
  type WrittenContractDraft,
} from "@/lib/schemas/written-contract";

type TextToken = {
  text: string;
  bold: boolean;
  italics?: boolean;
  underline?: boolean;
  break?: boolean;
};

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

type ParagraphKind = "heading" | "subheading" | "list" | "body";

function classifyParagraph(tokens: TextToken[]): ParagraphKind {
  const text = tokens.filter((token) => !token.break).map((token) => token.text).join(" ").trim();
  if (!text) return "body";
  if (/^•/.test(text)) return "list";
  if (/^CAP\.?\s*\d+/i.test(text)) return "heading";
  if (/^(Art\.|ART\.|\d+([.)]|\s))/i.test(text)) return "subheading";
  if (text.length <= 90 && text === text.toLocaleUpperCase("ro-RO")) return "heading";
  return "body";
}

function parseBody(html: string): Array<{ tokens: TextToken[]; kind: ParagraphKind }> {
  const fragments = html.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) ?? [html];
  return fragments.flatMap((fragment) => {
    const isList = /<li\b/i.test(fragment);
    const inner = fragment
      .replace(/^<p\b[^>]*>/i, "")
      .replace(/<\/p>$/i, "")
      .replace(/<b\b([^>]*)>/gi, "<strong$1>")
      .replace(/<\/b>/gi, "</strong>")
      .replace(/<i\b([^>]*)>/gi, "<em$1>")
      .replace(/<\/i>/gi, "</em>")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n• ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<\/(?:div|ul|ol)>/gi, "\n")
      .replace(/<[^>]+>/g, (tag) =>
        /^(?:<\/?(?:strong|em|u)\b)/i.test(tag) ? tag : "",
      );
    const tokens: TextToken[] = [];
    const marker = /(<(?:strong|em|u)\b[^>]*>|<\/(?:strong|em|u)>|\n)/gi;
    let bold = false;
    let italics = false;
    let underline = false;
    let cursor = 0;
    const append = (raw: string) => {
      const text = decodeEntities(raw.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ");
      if (text) tokens.push({ text, bold, italics, underline });
    };
    let match: RegExpExecArray | null;
    while ((match = marker.exec(inner)) !== null) {
      append(inner.slice(cursor, match.index));
      if (match[0] === "\n") {
        tokens.push({ text: "", bold, italics, underline, break: true });
      } else {
        const opening = !/^<\//.test(match[0]);
        if (/strong/i.test(match[0])) bold = opening;
        else if (/em/i.test(match[0])) italics = opening;
        else underline = opening;
      }
      cursor = marker.lastIndex;
    }
    append(inner.slice(cursor));
    while (tokens[0]?.break) tokens.shift();
    while (tokens.at(-1)?.break) tokens.pop();
    const visible = tokens.filter((token) => !token.break).map((token) => token.text).join("").trim();
    if (!visible) return [];
    return [{ tokens, kind: isList || /^•/.test(visible) ? "list" : classifyParagraph(tokens) }];
  });
}

function bodyParagraph(tokens: TextToken[], kind: ParagraphKind): Paragraph {
  const size = kind === "heading" ? 28 : kind === "subheading" ? 25 : 24;
  const emphasizeAll = kind === "heading";
  const runs: TextRun[] = [];
  let firstTextToken = true;
  for (const token of tokens) {
    if (token.break) {
      runs.push(new TextRun({ break: 1 }));
      continue;
    }
    runs.push(new TextRun({
      text: token.text,
      bold: token.bold || emphasizeAll || (kind === "subheading" && firstTextToken),
      italics: token.italics,
      underline: token.underline ? {} : undefined,
      font: "Arial",
      size,
    }));
    firstTextToken = false;
  }
  const spacing = kind === "heading"
    ? { before: 360, after: 240, line: 480 }
    : kind === "subheading"
      ? { before: 240, after: 160, line: 400 }
      : kind === "list"
        ? { before: 80, after: 160, line: 360 }
        : { after: 240, line: 360 };
  return new Paragraph({
    children: runs,
    spacing,
    indent: kind === "list" ? { left: 560, hanging: 240 } : kind === "body" ? { left: 120, firstLine: 200 } : undefined,
  });
}

export async function renderWrittenContractDocx(draft: WrittenContractDraft): Promise<Buffer> {
  const document = WrittenContractDraftSchema.parse(draft);
  const children: Paragraph[] = [
    new Paragraph({
      children: [new TextRun({ text: document.title.trim() || "Contract scris", bold: true, font: "Arial", size: 40 })],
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
