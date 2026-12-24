import { getStaffView, needsStaffView } from '../features/staff/session-view';
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.PROD ? '' : 'http://localhost:3000');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export async function fetchJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const scoped = needsStaffView(path, (init?.method ?? 'GET').toUpperCase());
  const view = scoped ? getStaffView() : null;
  if (scoped && !view)
    throw new ApiError(409, 'STAFF_VIEW_CHANGED', 'Personel oturumu doğrulanmadan işlem yapılamaz.');
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'X-Requested-With': 'restaurant-app',
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
      ...(view ? { 'X-Staff-View': view } : {}),
    },
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    let code: string | undefined;
    let message = `Sunucu isteği tamamlanamadı (${response.status}).`;

    if (contentType.includes('application/json')) {
      try {
        const body = (await response.json()) as {
          message?: string;
          code?: string;
        };
        code = body.code;
        if (body?.message) {
          message = body.message;
        }
      } catch {
        // Keep default message when body parsing fails.
      }
    }

    // Ignore stale responses from a request started under an earlier signed-in identity.
    if (scoped && view === getStaffView()) {
      if (response.status === 401) window.dispatchEvent(new Event('staff-session-expired'));
      if (response.status === 409 && code === 'STAFF_VIEW_CHANGED')
        window.dispatchEvent(new Event('staff-revalidate'));
    }
    throw new ApiError(response.status, code, message);
  }

  let data: T;
  try {
    data = (await response.json()) as T;
  } catch {
    throw new Error('Sunucudan geçerli yanıt alınamadı.');
  }
  if (scoped && view !== getStaffView())
    throw new ApiError(
      409,
      'STAFF_VIEW_CHANGED',
      'Açık hesap değişti. Önceki işlem bu ekranda yeniden gönderilmedi.',
    );
  return data;
}
