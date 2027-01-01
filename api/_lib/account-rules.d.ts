export declare const LIMITS: {
  channelName: number;
  channelDescription: number;
  articleTitle: number;
  articleCategories: number;
  profileText: number;
  apiKeyName: number;
  activeApiKeys: number;
  apiKeyDays: number;
};
export declare function textProblem(label: string, value: unknown, max: number, current?: unknown): string | null;
export declare function usernameProblem(name: unknown): string | null;
export declare function defaultUsername(): string;
export declare function usernameTaken(sb: any, name: string, exceptUserId?: number): Promise<boolean>;
export declare function isReservedChannelName(name: unknown): boolean;
export declare function expiryProblem(days: unknown): string | null;
export declare function activeApiKeys(sb: any, userId: number): Promise<{ id: string; expires_at: string | null }[]>;
