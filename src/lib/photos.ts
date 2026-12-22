// Object-URL cache for photo bytes fetched from the backend, plus a hook to use them.
import { useEffect, useState } from "react";
import { photos } from "./api";

const urls = new Map<string, Promise<string>>();

export function photoUrl(id: number, kind: "thumb" | "full"): Promise<string> {
  const key = `${kind}:${id}`;
  let p = urls.get(key);
  if (!p) {
    p = photos.bytes(id, kind === "thumb").then((buf) => URL.createObjectURL(new Blob([buf], { type: "image/jpeg" })));
    p.catch(() => urls.delete(key));
    urls.set(key, p);
  }
  return p;
}

export function usePhotoUrl(id: number | null | undefined, kind: "thumb" | "full"): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (id == null) return;
    photoUrl(id, kind).then((u) => { if (live) setUrl(u); }).catch(() => {});
    return () => { live = false; };
  }, [id, kind]);
  return url;
}
