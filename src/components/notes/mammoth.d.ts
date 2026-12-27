/**
 * Ambient module declaration for mammoth (docx -> text). The package ships no
 * TypeScript types of its own; we only use extractRawText in the browser.
 */
declare module 'mammoth' {
  export interface MammothResult {
    value: string;
    messages: unknown[];
  }
  export function extractRawText(options: { arrayBuffer: ArrayBuffer }): Promise<MammothResult>;
  export function convertToHtml(options: { arrayBuffer: ArrayBuffer }): Promise<MammothResult>;
}
