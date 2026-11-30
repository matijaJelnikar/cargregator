import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";
import d1NextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/d1-next-tag-cache";

// Without an incremental cache every request re-renders its page, ISR included, which blew the free plan's 10 ms CPU
// limit. Pages and Supabase fetches are cached in R2 (private bucket `cargregator-cache`, not the public photo bucket),
// with the Cache API in front. The D1 tag cache makes the admin's revalidateTag() reach the cached guide pages, and the
// memory queue re-renders stale pages through the WORKER_SELF_REFERENCE binding.
export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(r2IncrementalCache, { mode: "long-lived" }),
  tagCache: d1NextTagCache,
  queue: memoryQueue,
  // Serves cache hits before the Next.js server loads: the main CPU saving. Must be off if PPR is ever enabled.
  enableCacheInterception: true,
});
