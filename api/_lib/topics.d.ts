/** Types for topics.js. Contract: docs/feed-api.md. */
export interface Topic {
  slug: string;
  name: string;
  categoryIds: number[];
  /** Every category id in the topic, sub-categories included. */
  ids: Set<number>;
  parent: string | null;
  children: Set<string>;
  count: number;
  latestAt: string | null;
  indexable: boolean;
}
export interface TopicIndex {
  topics: Map<string, Topic>;
  get(slug: unknown): Topic | null;
  topicOfCategory(id: unknown): { slug: string; name: string } | null;
  parentsOf(slug: string): { slug: string; name: string }[];
  childrenOf(slug: string): { slug: string; name: string; count: number }[];
  list(): Topic[];
}
export declare const TOPICS_CACHE: string;
export declare function buildTopicIndex(categories: any[], articles: any[], links: any[]): TopicIndex;
export declare function loadTopicIndex(sb: any, opts?: { maxAgeMs?: number }): Promise<TopicIndex>;
export declare function topicListItem(t: Topic): { slug: string; name: string; count: number; parent: string | null; indexable: boolean };
export declare function registerTopicRoutes(app: unknown, deps: { supabase: any }): void;
export declare function _resetTopicState(): void;
