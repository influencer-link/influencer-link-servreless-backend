import "dotenv/config";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  getConnectedAccountsForUser,
  getLastStoredDateForAccount,
  getPool,
  getSocialAccountForSync,
  upsertSocialDailyMetric,
} from "./db.js";
import { fetchMetaDailyMetric } from "./providers/meta.js";
import { fetchYouTubeDailyMetric } from "./providers/youtube.js";
import type { SocialDailyQueueMessage } from "./types.js";

function buildDateRange(lastStoredDate: string | null, maxDays = 90): string[] {
  const today = new Date();
  const todayUtc = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const minStartUtc = new Date(todayUtc);
  minStartUtc.setUTCDate(todayUtc.getUTCDate() - (maxDays - 1));

  let startUtc = minStartUtc;
  if (lastStoredDate) {
    const parsed = new Date(`${lastStoredDate}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed > minStartUtc) {
      startUtc = parsed <= todayUtc ? parsed : todayUtc;
    }
  }

  const dates: string[] = [];
  const cursor = new Date(startUtc);
  while (cursor <= todayUtc) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

async function main() {
  const payloadPath = resolve(process.cwd(), "test-payload.json");
  const raw = readFileSync(payloadPath, "utf8");
  const parsed = JSON.parse(raw) as SocialDailyQueueMessage | SocialDailyQueueMessage[];
  const messages = Array.isArray(parsed) ? parsed : [parsed];

  for (const msg of messages) {
    const accounts = msg.socialAccountId
      ? [await getSocialAccountForSync(msg.socialAccountId)].filter(
          (a): a is NonNullable<typeof a> => Boolean(a),
        )
      : await getConnectedAccountsForUser(msg.userId, msg.platform);

    if (accounts.length === 0) {
      console.error("No connected social accounts found for:", msg);
      continue;
    }

    for (const account of accounts) {
      const dates = msg.date
        ? [msg.date]
        : buildDateRange(await getLastStoredDateForAccount(account.id), 90);

      console.log(
        `Syncing ${account.platform} (${account.id}): ${dates.length} day(s) [${dates[0]} -> ${dates[dates.length - 1]}]`,
      );

      try {
        for (const targetDate of dates) {
          const metric =
            account.platform === "YOUTUBE"
              ? await fetchYouTubeDailyMetric(account, targetDate)
              : await fetchMetaDailyMetric(account, targetDate);

          await upsertSocialDailyMetric(metric);
          console.log("Upserted:", {
            platform: metric.platform,
            date: metric.date,
            followersCount: metric.followersCount,
            views: metric.views,
            reach: metric.reach,
            likes: metric.likes,
            comments: metric.comments,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`Skipped remaining days for ${account.platform} (${account.id}): ${msg}`);
      }
    }
  }

  await getPool().end();
}

main().catch((err) => {
  console.error("Local test failed:", err);
  process.exit(1);
});
