export const profilePhotoEndpoint = "/api/auth/profile/photo";
export const maxPhotoBytes = 2 * 1024 * 1024;

export async function readPhotoBlob(response: Response) {
  const blob = await response.blob();
  if (
    blob.type !== "image/jpeg" ||
    blob.size === 0 ||
    blob.size > maxPhotoBytes
  )
    throw new Error("Invalid photo response");
  return blob;
}
