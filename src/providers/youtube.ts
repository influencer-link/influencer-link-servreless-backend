import { updateSocialAccountToken } from "../db.js";
import type { DailyMetricPayload, SocialAccountRow } from "../types.js";

function toIntOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
  if (typeof val === "string" && val.trim()) {
    const parsed = Number.parseInt(val, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function refreshYouTubeAccessToken(
  account: SocialAccountRow,
  forceRefresh = false,
): Promise<string> {
  if (!account.refreshToken) {
    if (!forceRefresh && account.accessToken) {
      return account.accessToken;
    }
    throw new Error("YouTube refreshToken is missing; reconnect YouTube.");
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    if (!forceRefresh && account.accessToken) {
      return account.accessToken;
    }
    throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing in .env for token refresh.");
  }

  const needsRefresh =
    forceRefresh ||
    !account.accessToken ||
    !account.tokenExpiresAt ||
    account.tokenExpiresAt.getTime() < Date.now() + 60_000;

  if (!needsRefresh && account.accessToken) {
    return account.accessToken;
  }

  const payload = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: account.refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: payload.toString(),
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || `Google token refresh failed (${res.status})`);
  }

  const expiresAt =
    typeof json.expires_in === "number"
      ? new Date(Date.now() + json.expires_in * 1000)
      : null;
  await updateSocialAccountToken(account.id, json.access_token, expiresAt);
  account.accessToken = json.access_token;
  account.tokenExpiresAt = expiresAt;
  return json.access_token;
}

type YouTubeErrorPayload = {
  error?: { code?: number; status?: string; message?: string };
} | null;

function isYouTubeAuthError(res: unknown): boolean {
  const err = (res as YouTubeErrorPayload)?.error;
  if (!err) return false;
  return (
    err.code === 401 ||
    err.status === "UNAUTHENTICATED" ||
    /invalid authentication credentials/i.test(err.message ?? "")
  );
}

async function fetchYouTubeReports(
  accessToken: string,
  analyticsUrl: URL,
  impressionsUrl: URL,
  channelUrl: URL,
) {
  const headers = { Authorization: `Bearer ${accessToken}` };
  return Promise.all([
    fetch(analyticsUrl.toString(), { headers }).then((r) => r.json()).catch(() => null),
    fetch(impressionsUrl.toString(), { headers }).then((r) => r.json()).catch(() => null),
    fetch(channelUrl.toString(), { headers }).then((r) => r.json()).catch(() => null),
  ]);
}

export async function fetchYouTubeDailyMetric(
  account: SocialAccountRow,
  date: string,
): Promise<DailyMetricPayload> {
  const accessToken = await refreshYouTubeAccessToken(account);

  const analyticsUrl = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  analyticsUrl.searchParams.set("ids", "channel==MINE");
  analyticsUrl.searchParams.set("startDate", date);
  analyticsUrl.searchParams.set("endDate", date);
  analyticsUrl.searchParams.set(
    "metrics",
    "views,estimatedMinutesWatched,likes,comments,shares,subscribersGained,subscribersLost",
  );

  const impressionsUrl = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  impressionsUrl.searchParams.set("ids", "channel==MINE");
  impressionsUrl.searchParams.set("startDate", date);
  impressionsUrl.searchParams.set("endDate", date);
  impressionsUrl.searchParams.set("metrics", "impressions");

  const channelUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
  channelUrl.searchParams.set("part", "statistics");
  channelUrl.searchParams.set("mine", "true");

  let [analyticsRes, impressionsRes, channelRes] = await fetchYouTubeReports(
    accessToken,
    analyticsUrl,
    impressionsUrl,
    channelUrl,
  );

  if (isYouTubeAuthError(analyticsRes) || isYouTubeAuthError(channelRes)) {
    const freshToken = await refreshYouTubeAccessToken(account, true);
    [analyticsRes, impressionsRes, channelRes] = await fetchYouTubeReports(
      freshToken,
      analyticsUrl,
      impressionsUrl,
      channelUrl,
    );
    if (isYouTubeAuthError(analyticsRes) || isYouTubeAuthError(channelRes)) {
      throw new Error("YouTube authentication failed even after token refresh; reconnect YouTube.");
    }
  }

  if ((analyticsRes as { error?: { message?: string } } | null)?.error) {
    console.warn(
      `[YouTube ${date}] Analytics error:`,
      (analyticsRes as { error: { message?: string } }).error.message,
    );
  }

  const row = (analyticsRes as { rows?: Array<Array<number | string>> } | null)?.rows?.[0] ?? [];
  const impRow = (impressionsRes as { rows?: Array<Array<number | string>> } | null)?.rows?.[0] ?? [];
  const subscriberCount = toIntOrNull(
    (channelRes as { items?: Array<{ statistics?: { subscriberCount?: string } }> } | null)
      ?.items?.[0]?.statistics?.subscriberCount,
  );

  return {
    socialAccountId: account.id,
    userId: account.userId,
    platform: "YOUTUBE",
    date,
    followersCount: subscriberCount,
    followersGained: toIntOrNull(row[5]),
    followersLost: toIntOrNull(row[6]),
    views: toIntOrNull(row[0]),
    reach: null,
    impressions: toIntOrNull(impRow[0]),
    likes: toIntOrNull(row[2]),
    comments: toIntOrNull(row[3]),
    shares: toIntOrNull(row[4]),
    saves: null,
    watchMinutes: toIntOrNull(row[1]),
    rawPayload: {
      analytics: analyticsRes,
      impressions: impressionsRes,
    },
  };
}
