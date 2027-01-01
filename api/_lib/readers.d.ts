export declare const READERS_PER_ADDRESS: number;
export declare function addressOf(ip: string): string;
export declare function anonymousReader(req: any, articleId: number, secret: string): { id: string; legacyId: string; address: string };
export declare function recordReader(
  sb: any,
  options: { articleId: number; userId?: number | null; reader?: { id: string; legacyId: string; address: string } | null; now?: number }
): Promise<boolean>;
