// Never persist authenticated responses, API responses, or mutation requests.
globalThis.addEventListener("install", (event) => {
  event.waitUntil(globalThis.skipWaiting());
});

globalThis.addEventListener("activate", (event) => {
  event.waitUntil(globalThis.clients.claim());
});

const offlinePage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark light"><title>Orvano</title>
<style>body{font:16px system-ui,sans-serif;max-width:28rem;margin:20vh auto;padding:24px;text-align:center}h1{font-size:32px}a{display:inline-block;padding:14px 22px;background:#2858d8;color:white;border-radius:12px;text-decoration:none}</style>
<h1>Orvano</h1><p>No internet connection / Нет подключения к интернету</p><p>Connect to the internet to continue.<br>Подключитесь к интернету, чтобы продолжить.</p><a href="">Retry / Повторить</a></html>`;

globalThis.addEventListener("fetch", (event) => {
  const request = event.request;
  if (
    request.method !== "GET" ||
    request.mode !== "navigate" ||
    new URL(request.url).origin !== globalThis.location.origin ||
    new URL(request.url).pathname.startsWith("/api/")
  )
    return;
  event.respondWith(
    fetch(request, { cache: "no-store" }).catch(
      () =>
        new Response(offlinePage, {
          status: 503,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }),
    ),
  );
});
