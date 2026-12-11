import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { DailyMetricPayload, SocialAccountRow } from "./types.js";

let pool: Pool | null = null;

function buildPoolConfig(connectionString: string) {
  const usesTls =
    /\bsslmode=(require|verify-ca|verify-full|no-verify)\b/i.test(connectionString) ||
    /\.(supabase\.com|aivencloud\.com)\b/i.test(connectionString);

  if (!usesTls) {
    return { connectionString };
  }

  let sanitizedUrl = connectionString;
  try {
    const parsed = new URL(connectionString);
    parsed.searchParams.delete("sslmode");
    sanitizedUrl = parsed.toString();
  } catch {
    sanitizedUrl = connectionString
      .replace(/([?&])sslmode=[^&]*&?/i, "$1")
      .replace(/[?&]$/, "");
  }

  return {
    connectionString: sanitizedUrl,
    ssl: { rejectUnauthorized: false },
  };
}

export function getPool(): Pool {
  if (pool) return pool;
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error("DATABASE_URL environment variable is required.");
  }
  pool = new Pool({
    ...buildPoolConfig(url),
    max: 1, // Keep 1 connection per serverless invocation to protect DB pool
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 10000,
  });
  return pool;
}

export async function getSocialAccountForSync(
  socialAccountId: string,
): Promise<SocialAccountRow | null> {
  const db = getPool();
  const res = await db.query(
    `
    SELECT
      sa."id",
      sa."userId",
      sa."platform",
      sa."status",
      sa."providerAccountId",
      sa."accessToken",
      sa."refreshToken",
      sa."tokenExpiresAt",
      mad."pageId",
      mad."pageAccessToken",
      mad."instagramAccountId"
    FROM "SocialAccount" sa
    LEFT JOIN "MetaAccountDetail" mad ON mad."socialAccountId" = sa."id"
    WHERE sa."id" = $1
    LIMIT 1
    `,
    [socialAccountId],
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return mapAccountRow(res.rows[0]);
}

function mapAccountRow(row: any): SocialAccountRow {
  return {
    id: row.id,
    userId: row.userId,
    platform: row.platform,
    status: row.status,
    providerAccountId: row.providerAccountId,
    accessToken: row.accessToken,
    refreshToken: row.refreshToken,
    tokenExpiresAt: row.tokenExpiresAt ? new Date(row.tokenExpiresAt) : null,
    pageId: row.pageId ?? null,
    pageAccessToken: row.pageAccessToken ?? null,
    instagramAccountId: row.instagramAccountId ?? null,
  };
}

export async function getConnectedAccountsForUser(
  userId: string,
  platform?: string,
): Promise<SocialAccountRow[]> {
  const db = getPool();
  const params: unknown[] = [userId];
  let platformFilter = "";
  if (platform) {
    params.push(platform);
    platformFilter = `AND sa."platform" = $2::"SocialPlatform"`;
  }

  const res = await db.query(
    `
    SELECT
      sa."id",
      sa."userId",
      sa."platform",
      sa."status",
      sa."providerAccountId",
      sa."accessToken",
      sa."refreshToken",
      sa."tokenExpiresAt",
      mad."pageId",
      mad."pageAccessToken",
      mad."instagramAccountId"
    FROM "SocialAccount" sa
    LEFT JOIN "MetaAccountDetail" mad ON mad."socialAccountId" = sa."id"
    WHERE sa."userId" = $1
      AND sa."status" = 'CONNECTED'
      ${platformFilter}
    `,
    params,
  );

  return res.rows.map(mapAccountRow);
}

export async function getLastStoredDateForAccount(
  socialAccountId: string,
): Promise<string | null> {
  const db = getPool();
  const res = await db.query(
    `
    SELECT "date"
    FROM "SocialDailyMetric"
    WHERE "socialAccountId" = $1
    ORDER BY "date" DESC
    LIMIT 1
    `,
    [socialAccountId],
  );
  return (res.rows[0]?.date as string | undefined) ?? null;
}

export async function updateSocialAccountToken(
  socialAccountId: string,
  accessToken: string,
  tokenExpiresAt: Date | null,
) {
  const db = getPool();
  await db.query(
    `
    UPDATE "SocialAccount"
    SET "accessToken" = $2, "tokenExpiresAt" = $3, "updatedAt" = NOW()
    WHERE "id" = $1
    `,
    [socialAccountId, accessToken, tokenExpiresAt],
  );
}

export async function upsertSocialDailyMetric(payload: DailyMetricPayload) {
  const db = getPool();
  const id = randomUUID();
  await db.query(
    `
    INSERT INTO "SocialDailyMetric" (
      "id",
      "socialAccountId",
      "userId",
      "platform",
      "date",
      "followersCount",
      "followersGained",
      "followersLost",
      "views",
      "reach",
      "impressions",
      "likes",
      "comments",
      "shares",
      "saves",
      "watchMinutes",
      "rawPayload",
      "createdAt",
      "updatedAt"
    ) VALUES (
      $1, $2, $3, $4::"SocialPlatform", $5,
      $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb,
      NOW(), NOW()
    )
    ON CONFLICT ("socialAccountId", "date") DO UPDATE SET
      "followersCount" = COALESCE(EXCLUDED."followersCount", "SocialDailyMetric"."followersCount"),
      "followersGained" = COALESCE(EXCLUDED."followersGained", "SocialDailyMetric"."followersGained"),
      "followersLost" = COALESCE(EXCLUDED."followersLost", "SocialDailyMetric"."followersLost"),
      "views" = COALESCE(EXCLUDED."views", "SocialDailyMetric"."views"),
      "reach" = COALESCE(EXCLUDED."reach", "SocialDailyMetric"."reach"),
      "impressions" = COALESCE(EXCLUDED."impressions", "SocialDailyMetric"."impressions"),
      "likes" = COALESCE(EXCLUDED."likes", "SocialDailyMetric"."likes"),
      "comments" = COALESCE(EXCLUDED."comments", "SocialDailyMetric"."comments"),
      "shares" = COALESCE(EXCLUDED."shares", "SocialDailyMetric"."shares"),
      "saves" = COALESCE(EXCLUDED."saves", "SocialDailyMetric"."saves"),
      "watchMinutes" = COALESCE(EXCLUDED."watchMinutes", "SocialDailyMetric"."watchMinutes"),
      "rawPayload" = EXCLUDED."rawPayload",
      "updatedAt" = NOW()
    `,
    [
      id,
      payload.socialAccountId,
      payload.userId,
      payload.platform,
      payload.date,
      payload.followersCount,
      payload.followersGained,
      payload.followersLost,
      payload.views,
      payload.reach,
      payload.impressions,
      payload.likes,
      payload.comments,
      payload.shares,
      payload.saves,
      payload.watchMinutes,
      JSON.stringify(payload.rawPayload),
    ],
  );
}
