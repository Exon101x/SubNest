import type {
  BotSettings,
  BotStatus,
  CustomWhisperModelConfig,
  JobRecord,
  QueueSnapshot,
  SubtitleFormat,
  SubtitleStyle,
  SystemDiagnostics,
  WhisperModelId,
} from '../shared/types.ts';

export interface AuthStatusResponse {
  passcodeRequired: boolean;
  passcodeFromEnv: boolean;
  authenticated: boolean;
}

export interface JobDetailResponse {
  job: JobRecord;
  previews: {
    srt: string;
    vtt: string;
    ass: string;
    txt: string;
    json: string;
  };
}

function buildHeaders(token: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function requestJson<T>(
  url: string,
  token: string | null,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: buildHeaders(
      token,
      init?.body ? { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) } : (init?.headers as Record<string, string> | undefined),
    ),
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getAuthStatus(token: string | null): Promise<AuthStatusResponse> {
    return requestJson<AuthStatusResponse>('/api/auth/status', token);
  },

  login(passcode: string): Promise<{ token: string; authenticated: boolean }> {
    return requestJson('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
  },

  logout(token: string | null): Promise<{ ok: boolean }> {
    return requestJson('/api/auth/logout', token, { method: 'POST' });
  },

  updatePasscode(
    token: string | null,
    passcode: string | null,
  ): Promise<{ passcodeRequired: boolean; token: string | null }> {
    return requestJson('/api/auth/passcode', token, {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
  },

  getState(token: string | null): Promise<QueueSnapshot> {
    return requestJson<QueueSnapshot>('/api/state', token);
  },

  getJobDetail(token: string | null, id: string): Promise<JobDetailResponse> {
    return requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}`, token);
  },

  uploadLocalMedia(
    token: string | null,
    params: {
      file: File;
      model: WhisperModelId;
      language: string;
      formats: SubtitleFormat[];
      subtitleStyle?: SubtitleStyle;
      onUploadProgress?: (pct: number) => void;
    },
  ): Promise<{ job: JobRecord }> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('media', params.file, params.file.name);
      form.append('model', params.model);
      form.append('language', params.language);
      form.append('formats', JSON.stringify(params.formats));
      if (params.subtitleStyle) {
        form.append('subtitleStyle', JSON.stringify(params.subtitleStyle));
      }

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/jobs/upload');
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && params.onUploadProgress) {
          params.onUploadProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };

      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}') as { job?: JobRecord; error?: string };
          if (xhr.status >= 200 && xhr.status < 300 && parsed.job) {
            resolve({ job: parsed.job });
          } else {
            reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading local media'));
      xhr.send(form);
    });
  },

  async downloadJobOutput(
    token: string | null,
    jobId: string,
    format: SubtitleFormat,
    fallbackFileName: string,
  ): Promise<void> {
    const res = await fetch(
      `/api/jobs/${encodeURIComponent(jobId)}/download/${encodeURIComponent(format)}`,
      { headers: buildHeaders(token) },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  prioritizeJob(token: string | null, id: string): Promise<{ job: JobRecord }> {
    return requestJson(`/api/jobs/${encodeURIComponent(id)}/prioritize`, token, { method: 'POST' });
  },

  cancelJob(token: string | null, id: string): Promise<{ job: JobRecord }> {
    return requestJson(`/api/jobs/${encodeURIComponent(id)}/cancel`, token, { method: 'POST' });
  },

  retryJob(
    token: string | null,
    id: string,
    overrides?: { model?: WhisperModelId; language?: string; requestedFormats?: SubtitleFormat[] },
  ): Promise<{ job: JobRecord }> {
    return requestJson(`/api/jobs/${encodeURIComponent(id)}/retry`, token, {
      method: 'POST',
      body: JSON.stringify(overrides ?? {}),
    });
  },

  restyleJob(
    token: string | null,
    id: string,
    payload: { subtitleStyle: Partial<SubtitleStyle>; reburnMp4?: boolean },
  ): Promise<JobDetailResponse> {
    return requestJson<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}/restyle`, token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteJob(token: string | null, id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/jobs/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
  },

  clearHistory(token: string | null): Promise<{ removed: number }> {
    return requestJson('/api/jobs/clear-history', token, { method: 'POST' });
  },

  pauseQueue(token: string | null): Promise<{ settings: BotSettings }> {
    return requestJson('/api/queue/pause', token, { method: 'POST' });
  },

  resumeQueue(token: string | null): Promise<{ settings: BotSettings }> {
    return requestJson('/api/queue/resume', token, { method: 'POST' });
  },

  updateSettings(token: string | null, partial: Partial<BotSettings>): Promise<{ settings: BotSettings }> {
    return requestJson('/api/settings', token, {
      method: 'PATCH',
      body: JSON.stringify(partial),
    });
  },

  toggleBot(token: string | null, enabled: boolean): Promise<{ botStatus: BotStatus }> {
    return requestJson('/api/bot/toggle', token, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  },

  preloadModel(token: string | null, modelId: WhisperModelId): Promise<{ diagnostics: SystemDiagnostics }> {
    return requestJson('/api/models/preload', token, {
      method: 'POST',
      body: JSON.stringify({ modelId }),
    });
  },

  addCustomModel(
    token: string | null,
    payload: Partial<CustomWhisperModelConfig>,
  ): Promise<{
    model: CustomWhisperModelConfig;
    settings: BotSettings;
    diagnostics: SystemDiagnostics;
  }> {
    return requestJson('/api/models/custom', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  removeCustomModel(
    token: string | null,
    id: string,
  ): Promise<{ ok: boolean; settings: BotSettings; diagnostics: SystemDiagnostics }> {
    return requestJson(`/api/models/custom/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },
};
