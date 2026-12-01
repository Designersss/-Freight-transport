import { readFileSync } from "node:fs";

// The approved square Telegram avatar is also used as the welcome photo.
export const welcomeBanner = readFileSync(
  new URL("../assets/telegram-avatar.png", import.meta.url),
);
