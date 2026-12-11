import type { DailyMetricPayload, SocialAccountRow } from "../types.js";

function metaApiVersion() {
  return process.env.META_API_VERSION || "v27.0";
}

function toIntOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
  if (typeof val === "string" && val.trim()) {
    const parsed = Number.parseInt(val, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function nextDayIso(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function fetchMetaJson(path: string, accessToken: string, params: Record<string, string>) {
  const url = new URL(`https://graph.facebook.com/${metaApiVersion()}${path}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  url.searchParams.set("access_token", accessToken);
  const res = await fetch(url.toString());
  const json = await res.json();
  return { ok: res.ok, status: res.status, json };
}

function extractInsightValue(data: unknown, metricName: string): number | null {
  const rows = (data as { data?: Array<{ name?: string; values?: Array<{ value?: number }>; total_value?: { value?: number } }> } | null)?.data;
  if (!Array.isArray(rows)) return null;
  const match = rows.find((r) => r.name === metricName);
  if (!match) return null;
  if (typeof match.total_value?.value === "number") return Math.round(match.total_value.value);
  const val = match.values?.[0]?.value;
  return typeof val === "number" ? Math.round(val) : null;
}

export async function fetchMetaDailyMetric(
  account: SocialAccountRow,
  date: string,
): Promise<DailyMetricPayload> {
  const since = date;
  const until = nextDayIso(date);

  if (account.platform === "INSTAGRAM") {
    const igId = account.instagramAccountId ?? account.providerAccountId;
    const token = account.pageAccessToken ?? account.accessToken;
    if (!igId || !token) {
      throw new Error("Instagram ID or access token is missing.");
    }

    const [profileRes, reachViewsRes, followsRes] = await Promise.all([
      fetchMetaJson(`/${igId}`, token, { fields: "followers_count,media_count" }),
      fetchMetaJson(`/${igId}/insights`, token, {
        metric: "reach,views,profile_views",
        period: "day",
        metric_type: "total_value",
        since,
        until,
      }),
      fetchMetaJson(`/${igId}/insights`, token, {
        metric: "follows_and_unfollows",
        period: "day",
        metric_type: "total_value",
        since,
        until,
      }),
    ]);

    const followersCount = toIntOrNull((profileRes.json as { followers_count?: number })?.followers_count);
    const reach = extractInsightValue(reachViewsRes.json, "reach");
    const views = extractInsightValue(reachViewsRes.json, "views");

    return {
      socialAccountId: account.id,
      userId: account.userId,
      platform: "INSTAGRAM",
      date,
      followersCount,
      followersGained: extractInsightValue(followsRes.json, "follows_and_unfollows"),
      followersLost: null,
      views,
      reach,
      impressions: views,
      likes: null,
      comments: null,
      shares: null,
      saves: null,
      watchMinutes: null,
      rawPayload: {
        reachViews: reachViewsRes.json,
        follows: followsRes.json,
      },
    };
  }

  // FACEBOOK Page
  const pageId = account.pageId ?? account.providerAccountId;
  const pageToken = account.pageAccessToken ?? account.accessToken;
  if (!pageId || !pageToken) {
    throw new Error("Facebook Page ID or access token is missing.");
  }

  const [pageRes, insightsRes] = await Promise.all([
    fetchMetaJson(`/${pageId}`, pageToken, { fields: "followers_count,fan_count" }),
    fetchMetaJson(`/${pageId}/insights`, pageToken, {
      metric: "page_impressions_unique,page_post_engagements,page_views_total",
      period: "day",
      since,
      until,
    }),
  ]);

  const followersCount = toIntOrNull(
    (pageRes.json as { followers_count?: number; fan_count?: number })?.followers_count ??
      (pageRes.json as { fan_count?: number })?.fan_count,
  );

  return {
    socialAccountId: account.id,
    userId: account.userId,
    platform: "FACEBOOK",
    date,
    followersCount,
    followersGained: null,
    followersLost: null,
    views: extractInsightValue(insightsRes.json, "page_views_total"),
    reach: extractInsightValue(insightsRes.json, "page_impressions_unique"),
    impressions: extractInsightValue(insightsRes.json, "page_impressions_unique"),
    likes: extractInsightValue(insightsRes.json, "page_post_engagements"),
    comments: null,
    shares: null,
    saves: null,
    watchMinutes: null,
    rawPayload: {
      pageInsights: insightsRes.json,
    },
  };
}
