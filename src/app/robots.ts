import type { MetadataRoute } from "next";

/** Serves /robots.txt: single public page, nothing to hide from crawlers. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
  };
}
