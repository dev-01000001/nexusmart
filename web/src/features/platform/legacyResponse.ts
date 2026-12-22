// Responses for old marketplace URLs on the root host.

export function legacyRedirect(target: string): Response {
  return new Response(null, {
    status: 308,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
}

export function legacyNotFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** The gateway could not answer: a 404 would tell visitors and crawlers the page is gone. */
export function legacyUnavailable(): Response {
  return new Response("Hệ thống đang tạm bận. Vui lòng thử lại sau ít phút.", {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "60",
    },
  });
}

/** Route params may arrive encoded or already decoded; never throw on a stray `%`. */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
