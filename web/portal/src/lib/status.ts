export interface StatusState {
  ready: boolean;
  imageMode: string;
  audioMode: string;
  videoMode: 'chat' | 'task';
  videoModeForModel?: Record<string, 'chat' | 'task'>;
  shortFilm: boolean;
  ecommerceCanvas: boolean;
  githubLogin: boolean;
  googleLogin: boolean;
  mediaStorage: 'oss' | 'local';
}

let cached: StatusState | null = null;
let inflight: Promise<StatusState> | null = null;

export const DEFAULT_STATUS: StatusState = {
  ready: false,
  imageMode: 'auto',
  audioMode: 'auto',
  videoMode: 'chat',
  videoModeForModel: {},
  shortFilm: false,
  ecommerceCanvas: false,
  githubLogin: false,
  googleLogin: false,
  mediaStorage: 'local',
};

export function loadStatus(): Promise<StatusState> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = fetch('/api/status', { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error('status');
        const body = await response.json();
        const videoModeForModel: Record<string, 'chat' | 'task'> = {};
        if (body.videoModeForModel && typeof body.videoModeForModel === 'object') {
          for (const [id, mode] of Object.entries(body.videoModeForModel)) {
            if (mode === 'task' || mode === 'chat') videoModeForModel[id] = mode;
          }
        }
        cached = {
          ready: body.ready === true,
          imageMode: typeof body.imageMode === 'string' && body.imageMode ? body.imageMode : 'auto',
          audioMode: typeof body.audioMode === 'string' && body.audioMode ? body.audioMode : 'auto',
          videoMode: body.videoMode === 'task' ? 'task' : 'chat',
          videoModeForModel,
          shortFilm: body.shortFilm === true,
          ecommerceCanvas: body.ecommerceCanvas === true,
          githubLogin: body.githubLogin === true,
          googleLogin: body.googleLogin === true,
          mediaStorage: body.mediaStorage === 'oss' ? 'oss' : 'local',
        };
        return cached;
      })
      .catch(() => cached = { ...DEFAULT_STATUS })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function invalidateStatus() { cached = null; }
