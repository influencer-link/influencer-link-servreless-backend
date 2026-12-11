export type SocialPlatform = "YOUTUBE" | "INSTAGRAM" | "FACEBOOK";

export type SocialDailyQueueMessage = {
  userId: string;
  socialAccountId?: string;
  platform?: SocialPlatform;
  date?: string; // YYYY-MM-DD (defaults to today if omitted)
};

export type DailyMetricPayload = {
  socialAccountId: string;
  userId: string;
  platform: SocialPlatform;
  date: string;
  followersCount: number | null;
  followersGained: number | null;
  followersLost: number | null;
  views: number | null;
  reach: number | null;
  impressions: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  watchMinutes: number | null;
  rawPayload: Record<string, unknown>;
};

export type SocialAccountRow = {
  id: string;
  userId: string;
  platform: SocialPlatform;
  status: string;
  providerAccountId: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
  pageId: string | null;
  pageAccessToken: string | null;
  instagramAccountId: string | null;
};
