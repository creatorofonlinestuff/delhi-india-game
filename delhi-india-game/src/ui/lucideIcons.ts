import type { IconNode } from 'lucide';

export interface IconOptions {
  size?: number;
  className?: string;
  strokeWidth?: number;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function attrsToMarkup(attrs: IconNode[number][1]): string {
  let out = '';
  for (const [key, raw] of Object.entries(attrs)) {
    if (raw === undefined || raw === null) continue;
    out += ` ${key}="${escapeAttr(String(raw))}"`;
  }
  return out;
}

/**
 * Render a Lucide icon node (framework-free) as inline SVG markup so it can be
 * embedded in the vanilla TypeScript HUD template strings.
 */
export function iconSvg(node: IconNode, options: IconOptions = {}): string {
  const size = options.size ?? 14;
  const strokeWidth = options.strokeWidth ?? 2;
  const className = ['lucide', options.className].filter(Boolean).join(' ');
  const children = node.map(([tag, attrs]) => `<${tag}${attrsToMarkup(attrs)} />`).join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" ` +
    `fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" ` +
    `stroke-linejoin="round" class="${className}" aria-hidden="true" focusable="false">${children}</svg>`
  );
}
