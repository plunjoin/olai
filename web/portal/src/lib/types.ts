export type View = 'home' | 'chat' | 'image' | 'video' | 'music' | 'library' | 'gallery' | 'workflow';
export type MediaKind = 'image' | 'video' | 'music';
export type ConversationKind = 'chat' | MediaKind;
export interface Message {
  id: string; role: 'user' | 'assistant'; content: string; error?: string; interrupted?: boolean;
  /** Epoch ms; new messages are ordered and grouped by this value. */
  createdAt?: number;
  /** Media creation requests carry the kind and a request ID shared with their assets. */
  kind?: MediaKind;
  requestId?: string;
  images?: { url: string; name: string }[];
  files?: string[];
}
export interface Conversation { id: string; title: string; messages: Message[]; createdAt: number; updatedAt: number; kind?: ConversationKind; presetId?: string }
export interface CreationMeta { requestId?: string; conversationId?: string; revisionOf?: string; version?: number }
/** Which editable fields the work-info dialog actually changed.
 * Lyrics and cover are library-only; the plaza meta endpoint does not accept them. */
export interface WorkMetaChange {
  title: boolean;
  prompt: boolean;
  lyrics?: boolean;
  lrc?: boolean;
  cover?: boolean;
}
/** One frame of a product image set. The cover stays on the asset itself. */
export interface AssetImage {
  /** Result node id. Stable when that node is retried. Omitted on public gallery copies. */
  id?: string;
  url?: string;
  /** Public gallery only: resized copy of `url` for the filmstrip. */
  thumbnail?: string;
  blob?: Blob;
  title?: string;
  prompt?: string;
  imageWidth?: number;
  imageHeight?: number;
}
export interface Asset {
  id: string; kind: MediaKind; prompt: string; createdAt: number;
  status: 'pending' | 'completed' | 'failed'; remoteId?: string; url?: string; blob?: Blob;
  /** Owned works only. Missing means public, which is the default. */
  visibility?: 'public' | 'private';
  /** Links the asset to the conversation request that produced it. */
  requestId?: string;
  conversationId?: string;
  /** Video revisions point at the version they were generated from. */
  revisionOf?: string;
  version?: number;
  /** Public gallery only: resized copy of `url`/`coverUrl` for grid cards. */
  thumbnail?: string; coverThumbnail?: string;
  /** Public gallery only: account-backed engagement metrics. */
  favorite?: boolean; favoriteCount?: number; views?: number; downloads?: number; heat?: number;
  /** Public gallery only: the creator's display name and preset avatar theme. */
  author?: GalleryAuthor;
  /** Creator-supplied tags; public works expose them to the plaza search. */
  tags?: string[];
  /** Creator-supplied display name. Missing means the prompt/song fallback. */
  title?: string;
  /** Public gallery only: set when the signed-in viewer owns this work. */
  owner?: boolean;
  /** Public gallery only, owner-only: the record id used by 我的库. */
  recordId?: string;
  error?: string; options: Record<string, string | number>;
  /** Public display name of the model that produced the work. Never an upstream model ID. */
  modelLabel?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** Result node that produced the cover. Retries of that node replace the cover instead of appending. */
  coverNodeId?: string;
  /** Frames after the cover. Ecommerce canvas files one product set as one work. */
  images?: AssetImage[];
  lrc?: string;
  lyricsUrl?: string;
  lrcUrl?: string;
  lrcSource?: 'estimated' | 'audio' | 'manual';
  lrcError?: string;
  audioDuration?: number;
  coverUrl?: string;
  coverStatus?: 'pending' | 'completed' | 'failed';
  coverError?: string;
  song?: SongDraft;
  lyrics?: string;
}
export interface GalleryAuthor { name: string; avatar?: string; id?: string }
export interface GalleryComment { id: string; body: string; createdAt: number; author: GalleryAuthor }
export type SongSectionType = 'intro' | 'verse' | 'chorus' | 'bridge' | 'outro';
export interface SongSection { id: string; type: SongSectionType; direction: string; lyrics: string }
export interface SongDraft { title: string; style: string; instrumental: boolean; sections: SongSection[] }
export type ModelKind = 'chat' | 'image' | 'video' | 'music' | 'speech';
export interface Model {
  id: string;
  object?: string;
  display_name?: string;
  available?: boolean;
  engine?: string;
  /** 上游 /models 返回的能力类型；music 与 speech 分开 */
  kind?: ModelKind;
}
/** 按模型计价的档位；客户端只看到积分，不接触上游模型 ID。 */
export interface ModelPrices {
  image?: Record<string, number>;
  video?: Record<string, number>;
  music?: { perMinute?: number };
  chat?: { perMessage?: number };
}
export interface PublicModel {
  id: string;
  name: string;
  kind: ModelKind;
  prices: ModelPrices;
  /** 图片/视频模型支持的档位；缺省表示全部支持。 */
  tiers?: string[];
}
export type ImageEngineMode = 'auto' | 'native' | 'upstream' | 'interactions';
export interface Settings {
  temperature: number;
  imageEngineMode: ImageEngineMode;
}
export const DEFAULT_SETTINGS: Settings = {
  temperature: 0.7,
  imageEngineMode: 'auto',
};

