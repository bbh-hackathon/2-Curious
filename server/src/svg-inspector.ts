import type {
  SvgInspectionSummary,
  SvgLabelItem,
} from "@curious-minds/shared";
import { XMLParser } from "fast-xml-parser";

interface OrderedXmlNode {
  ":@"?: Record<string, unknown>;
  "#text"?: string | number;
  [tagName: string]: unknown;
}

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  allowBooleanAttributes: true,
});

function parseNumericAttr(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const match = value.trim().match(/^-?\d+(?:\.\d+)?/);
  if (!match) {
    return undefined;
  }
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function collectTextContent(children: unknown): string {
  if (!Array.isArray(children)) {
    return "";
  }
  const parts: string[] = [];
  for (const child of children) {
    if (typeof child !== "object" || child === null) {
      continue;
    }
    const node = child as OrderedXmlNode;
    if ("#text" in node && node["#text"] !== undefined) {
      const piece = String(node["#text"]);
      if (piece.trim().length > 0) {
        parts.push(piece.trim());
      }
      continue;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === ":@" || key === "#text" || key.startsWith("?")) {
        continue;
      }
      const nested = collectTextContent(value);
      if (nested.length > 0) {
        parts.push(nested);
      }
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function normalizeLabelKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Strictly read-only inspection of an F13 Espresso SVG document.
 * Never mutates, re-serializes, or strips the original SVG artwork.
 */
export function inspectSvgReadOnly(
  rawSvg: string,
  options: { hasPhoto?: boolean } = {},
): SvgInspectionSummary {
  const byteLength = Buffer.byteLength(rawSvg, "utf8");
  const hasPhoto = Boolean(options.hasPhoto);

  let parsed: unknown;
  try {
    parsed = xmlParser.parse(rawSvg);
  } catch {
    return {
      labels: [],
      groupIds: [],
      byteLength,
      hasPhoto,
    };
  }

  let viewBox: string | undefined;
  let width: number | undefined;
  let height: number | undefined;
  const labels: SvgLabelItem[] = [];
  const groupIds: string[] = [];
  const seenGroupIds = new Set<string>();

  const walk = (nodes: unknown, depth: number): void => {
    if (!Array.isArray(nodes)) {
      return;
    }

    for (const item of nodes) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const node = item as OrderedXmlNode;
      const attrs = node[":@"] ?? {};

      for (const [tag, value] of Object.entries(node)) {
        if (tag === ":@" || tag === "#text" || tag.startsWith("?") || tag.startsWith("!")) {
          continue;
        }

        const lowerTag = tag.toLowerCase();

        if (lowerTag === "svg" && viewBox === undefined) {
          const vb = attrs["@_viewBox"] ?? attrs["@_viewbox"];
          if (typeof vb === "string" && vb.trim().length > 0) {
            viewBox = vb.trim();
          }
          width = parseNumericAttr(attrs["@_width"]);
          height = parseNumericAttr(attrs["@_height"]);

          if ((!width || !height) && viewBox) {
            const vbParts = viewBox
              .split(/[\s,]+/)
              .map(Number)
              .filter((n) => Number.isFinite(n));
            if (vbParts.length === 4 && vbParts[2] > 0 && vbParts[3] > 0) {
              width = width ?? vbParts[2];
              height = height ?? vbParts[3];
            }
          }
        }

        if (lowerTag === "g" && depth <= 3) {
          const idAttr = attrs["@_id"];
          if (
            typeof idAttr === "string" &&
            idAttr.trim().length > 0 &&
            !seenGroupIds.has(idAttr.trim())
          ) {
            seenGroupIds.add(idAttr.trim());
            groupIds.push(idAttr.trim());
          }
        }

        if (lowerTag === "text") {
          const text = collectTextContent(value);
          if (text.length > 0) {
            labels.push({
              index: labels.length,
              text,
              x: parseNumericAttr(attrs["@_x"]),
              y: parseNumericAttr(attrs["@_y"]),
            });
          }
          continue;
        }

        walk(value, depth + 1);
      }
    }
  };

  walk(parsed, 0);

  // Deduplicate exact duplicate labels while preserving original order
  const uniqueLabels: SvgLabelItem[] = [];
  const seenTexts = new Set<string>();
  for (const label of labels) {
    const key = normalizeLabelKey(label.text);
    if (!seenTexts.has(key)) {
      seenTexts.add(key);
      uniqueLabels.push({
        ...label,
        index: uniqueLabels.length,
      });
    }
  }

  return {
    viewBox,
    width,
    height,
    labels: uniqueLabels,
    groupIds: groupIds.slice(0, 30),
    byteLength,
    hasPhoto,
  };
}
