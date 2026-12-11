import "dotenv/config";
import fdk from "@fnproject/fdk";
import {
  getConnectedAccountsForUser,
  getSocialAccountForSync,
  upsertSocialDailyMetric,
} from "./db.js";
import { fetchMetaDailyMetric } from "./providers/meta.js";
import { fetchYouTubeDailyMetric } from "./providers/youtube.js";
import type { SocialDailyQueueMessage } from "./types.js";

function normalizeQueueMessages(input: unknown): SocialDailyQueueMessage[] {
  if (!input) return [];

  const parseOne = (item: unknown): SocialDailyQueueMessage | null => {
    if (typeof item === "string") {
      try {
        return parseOne(JSON.parse(item));
      } catch {
        return null;
      }
    }
    if (typeof item === "object" && item !== null) {
      const obj = item as Record<string, unknown>;
      // Handle OCI Queue / Service Connector envelope `{ content: "..." }`
      if (typeof obj.content === "string") {
        return parseOne(obj.content);
      }
      if (typeof obj.userId === "string" && obj.userId.trim()) {
        return {
          userId: obj.userId.trim(),
          ...(typeof obj.socialAccountId === "string"
            ? { socialAccountId: obj.socialAccountId.trim() }
            : {}),
          ...(typeof obj.platform === "string"
            ? { platform: obj.platform as SocialDailyQueueMessage["platform"] }
            : {}),
          ...(typeof obj.date === "string" ? { date: obj.date.trim() } : {}),
        };
      }
    }
    return null;
  };

  if (Array.isArray(input)) {
    return input.map(parseOne).filter((m): m is SocialDailyQueueMessage => m !== null);
  }
  const single = parseOne(input);
  return single ? [single] : [];
}

async function processSingleMessage(msg: SocialDailyQueueMessage) {
  const targetDate = msg.date || new Date().toISOString().slice(0, 10);

  const accounts = msg.socialAccountId
    ? [await getSocialAccountForSync(msg.socialAccountId)].filter(
        (a): a is NonNullable<typeof a> => Boolean(a),
      )
    : await getConnectedAccountsForUser(msg.userId, msg.platform);

  const connected = accounts.filter((a) => a.status === "CONNECTED");
  if (connected.length === 0) {
    return [
      {
        status: "skipped",
        userId: msg.userId,
        date: targetDate,
        reason: "No CONNECTED social accounts found",
      },
    ];
  }

  const synced = [];
  for (const account of connected) {
    const dailyMetric =
      account.platform === "YOUTUBE"
        ? await fetchYouTubeDailyMetric(account, targetDate)
        : await fetchMetaDailyMetric(account, targetDate);

    await upsertSocialDailyMetric(dailyMetric);

    synced.push({
      status: "synced",
      socialAccountId: account.id,
      platform: account.platform,
      date: targetDate,
      views: dailyMetric.views,
      reach: dailyMetric.reach,
      followersCount: dailyMetric.followersCount,
    });
  }

  return synced;
}

fdk.handle(async (input: unknown) => {
  const messages = normalizeQueueMessages(input);
  if (messages.length === 0) {
    return { processed: 0, results: [] };
  }

  // Process sequentially one by one to respect API rate limits and DB pool size
  const results = [];
  for (const msg of messages) {
    const res = await processSingleMessage(msg);
    results.push(...res);
  }

  return {
    processed: results.length,
    results,
  };
});
