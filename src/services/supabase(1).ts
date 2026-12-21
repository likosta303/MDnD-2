import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  'https://eaaoksrchqfwfhwbjqio.supabase.co',
  'sb_publishable_vhmwFHJU5M_l6tFScecDLA_PhCj5QfM'
);

let pending: Promise<string> | undefined;

export function connectGuest(): Promise<string> {
  if (!pending) {
    pending = (async () => {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (data.session) return data.session.user.id;
      const result = await supabase.auth.signInAnonymously();
      if (result.error) throw result.error;
      if (!result.data.session) throw new Error('Не удалось получить гостевой доступ.');
      return result.data.session.user.id;
    })().finally(() => { pending = undefined; });
  }
  return pending;
}

export function errorMessage(error: unknown): string {
  const message = typeof error === 'object' && error !== null && 'message' in error
    ? String(error.message) : String(error);
  if (message.includes('Master already present')) return 'Место мастера уже занято.';
  if (message.includes('Session not found')) return 'Сессия больше не существует.';
  if (/Failed to fetch|NetworkError/i.test(message)) return 'Нет соединения с сервером. Проверьте интернет.';
  if (/Anonymous sign-ins are disabled/i.test(message)) return 'В Supabase отключён анонимный вход.';
  return message || 'Неизвестная ошибка';
}
