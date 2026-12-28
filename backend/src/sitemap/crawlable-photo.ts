import { CRAWLABLE_UPLOADS } from './api-robots.controller';

// Whether a crawler that follows robots.txt may open this photo. A photo we hand to a
// shopping feed or a link preview has to be open on the host it is on: our own
// uploads are, when their folder is in CRAWLABLE_UPLOADS. We cannot speak for a photo
// on somebody else's website.
export function crawlersMayOpen(url: string): boolean {
  const m = /^(?:https:\/\/api\.[a-z0-9.-]+)?\/uploads\/(?:([^/?#]+)\/)?/i.exec(
    url,
  );
  return !m || CRAWLABLE_UPLOADS.includes(m[1]);
}
