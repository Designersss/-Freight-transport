"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { profilePhotoEndpoint, readPhotoBlob } from "../../lib/profile-photo";

export function useCabinetAvatar(
  initials: string,
  revision: number,
  enabled: boolean,
) {
  const [photo, setPhoto] = useState<{ revision: number; url: string } | null>(
    null,
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let preview: string | null = null;
    async function load() {
      try {
        const response = await fetch(profilePhotoEndpoint, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const blob = await readPhotoBlob(response);
        if (controller.signal.aborted) return;
        preview = URL.createObjectURL(blob);
        setPhoto({ revision, url: preview });
      } catch {
        // The avatar is optional; retain initials if the photo is unavailable.
      }
    }
    void load();
    return () => {
      controller.abort();
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [enabled, revision]);

  return enabled && photo?.revision === revision ? (
    <Image
      unoptimized
      src={photo.url}
      alt=""
      width={30}
      height={30}
      className="size-full rounded-lg object-cover"
      onError={() => setPhoto(null)}
    />
  ) : (
    initials
  );
}
