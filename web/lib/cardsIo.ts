"use client";
/** Your recipe cards back to files: the same Markdown, usable without the app. */
import { type Cards, fileName } from "./cards";
import { downloadBlob } from "./io";

export const cardHref = (slug: string) => `/my-recipes/?r=${encodeURIComponent(slug)}`;

export async function exportCards(cards: Cards) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const folder = zip.folder("fiches")!;
  for (const c of Object.values(cards)) folder.file(fileName(c.slug), c.md);
  downloadBlob(`mes-recettes-${new Date().toISOString().slice(0, 10)}.zip`, await zip.generateAsync({ type: "blob" }));
}
export const exportCard = (slug: string, md: string) => downloadBlob(fileName(slug), new Blob([md], { type: "text/markdown" }));
