/* eslint-disable @next/next/no-img-element */
"use client";

import { useState } from "react";
import type { Entity } from "@/lib/types";

function hue(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

/** Images whose framing we control (TMDB posters, YouTube/recipe/artist thumbnails) fill the card;
 *  anything else (Wikipedia / Commons) is shown whole over a blurred copy so nothing gets cropped badly. */
const FILL_HOSTS = ["image.tmdb.org", "i.ytimg.com", "themealdb.com", "dzcdn.net"];

export default function EntityImage({
  e,
  aspect = "2/3",
  className = "",
  big = false,
  bare = false,
}: {
  e: Pick<Entity, "title" | "subtitle" | "image"> & { item?: Entity["item"] };
  aspect?: string;
  className?: string;
  big?: boolean;
  bare?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (e.image && !failed) {
    // a brand's logo: whole, with air around it, on the background it can be read on
    const plate = e.item?.meta?.logo;
    if (typeof plate === "string") {
      return (
        <div className={`grid w-full select-none place-items-center overflow-hidden ${plate === "light" ? "bg-[#f4f4f2]" : plate === "dark" ? "bg-[#151517]" : "bg-panel-2"} ${className}`} style={{ aspectRatio: aspect }}>
          <img src={e.image} alt={e.title} loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)}
               className={`object-contain ${plate === "own" ? "h-3/5 w-3/5 rounded-[18%]" : "h-1/2 w-2/3"}`} />
        </div>
      );
    }
    const fill = FILL_HOSTS.some((h) => e.image!.includes(h));
    if (fill) {
      return (
        <img src={e.image} alt={e.title} loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)}
             className={`w-full select-none object-cover ${className}`} style={{ aspectRatio: aspect }} />
      );
    }
    return (
      <div className={`relative w-full select-none overflow-hidden bg-panel-2 ${className}`} style={{ aspectRatio: aspect }}>
        <img src={e.image} alt="" aria-hidden loading="lazy" draggable={false} referrerPolicy="no-referrer"
             className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-xl" />
        <img src={e.image} alt={e.title} loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)}
             className="relative h-full w-full object-contain" />
      </div>
    );
  }
  const h = hue(e.title);
  return (
    <div
      className={`relative flex w-full select-none flex-col justify-end overflow-hidden p-4 ${className}`}
      style={{ aspectRatio: aspect, background: `linear-gradient(160deg, hsl(${h} 45% 24%), hsl(${(h + 40) % 360} 35% 10%) 75%)` }}
    >
      <div className="absolute -right-6 -top-6 h-32 w-32 rounded-full opacity-20" style={{ background: `hsl(${(h + 180) % 360} 70% 60%)`, filter: "blur(30px)" }} />
      {!bare && (
        <>
          <span className={`font-display leading-[0.95] text-white ${big ? "text-5xl" : "text-2xl"}`}>{e.title}</span>
          <span className="mt-2 line-clamp-1 text-xs text-white/60">{e.subtitle}</span>
        </>
      )}
    </div>
  );
}
