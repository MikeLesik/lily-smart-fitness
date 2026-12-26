import type { Env } from './env';
import type { User } from './db';
import { json } from './http';
import { getSessionUser } from './session';

/** Админы задаются секретом ADMIN_EMAILS (через запятую). Пустой список = админов нет. */
export function adminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** Пользователь-админ или готовый ответ 401/403. */
export async function requireAdmin(env: Env, request: Request): Promise<User | Response> {
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: 'login_required' }, 401);
  if (!adminEmails(env).includes(user.email.toLowerCase())) return json({ error: 'forbidden' }, 403);
  return user;
}

/**
 * Условие SQL «настоящий человек»: учётка не помечена тестовой (users.is_test) и не админская. Так свои заходы, пробные
 * заказы и учётки для проверок не идут в цифры сводки, блока «Сегодня» и рекламы.
 * alias: имя таблицы users в запросе; param: параметр со списком почт админов, например '?4' (значение даёт adminList).
 */
export function realUser(alias: string, param: string): string {
  return `${alias}.is_test = 0 AND lower(${alias}.email) NOT IN (SELECT value FROM json_each(${param}))`;
}

/** Почты админов для realUser: JSON-массив, одним параметром запроса. */
export function adminList(env: Env): string {
  return JSON.stringify(adminEmails(env));
}

/** Валюты оплаты доступа, выданного вручную. */
export const MANUAL_CURRENCIES = ['eur', 'rub', 'usd'] as const;

export interface ManualPayment {
  amount: number | null;
  currency: string | null;
  note: string | null;
}

/**
 * Оплата ручного доступа из тела запроса: amount в минимальных единицах (копейки, центы), целое от 0; null или
 * отсутствие суммы = оплата не записана. Заметка до 200 знаков. null = данные неверные.
 */
export function readManualPayment(body: { amount?: unknown; currency?: unknown; note?: unknown }): ManualPayment | null {
  const rawNote = body.note === undefined || body.note === null ? '' : body.note;
  if (typeof rawNote !== 'string' || rawNote.trim().length > 200) return null;
  const note = rawNote.trim() || null;
  if (body.amount === undefined || body.amount === null) return { amount: null, currency: null, note };
  if (typeof body.amount !== 'number' || !Number.isInteger(body.amount) || body.amount < 0 || body.amount > 1_000_000_000) return null;
  if (typeof body.currency !== 'string' || !(MANUAL_CURRENCIES as readonly string[]).includes(body.currency)) return null;
  return { amount: body.amount, currency: body.currency, note };
}

/** Ячейка CSV: кавычки удвоены, формулы (=, +, -, @) не исполнятся в Excel/Sheets. */
export function csvCell(value: unknown): string {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(header: string[], rows: unknown[][], filename: string): Response {
  const body = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
    },
  });
}
