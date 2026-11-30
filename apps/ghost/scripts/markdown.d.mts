export const SITE: string;
export const MD_LINK: RegExp;
export const PAGE_MARKER: RegExp;
export interface MdNode {
  tag?: string;
  attrs?: Record<string, string>;
  children?: MdNode[];
  text?: string;
}
export function decode(s: string): string;
export function parse(html: string): MdNode;
export function absUrl(href: string, base: string): string;
export function blocks(nodes: MdNode[] | undefined, ctx: { url: string }): string[];
export function pageToMarkdown(
  html: string,
  site?: string,
): {
  md: string;
  body: string;
  meta: { title: string; description: string; url: string; lang: string };
};
export function writeMarkdown(
  dist: string,
  opts?: { site?: string },
): { pages: number; problems: string[] };
