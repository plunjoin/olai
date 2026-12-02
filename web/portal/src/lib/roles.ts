import { request } from './api';

/** A private chat role. The body is the owner's own text and may be echoed back. */
export interface UserRole {
  id: string;
  name: string;
  prompt: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoleState {
  limit: number;
  maxLength: number;
  roles: UserRole[];
}

export const DEFAULT_ROLE_STATE: RoleState = { limit: 10, maxLength: 2000, roles: [] };

export const ROLE_ID = /^prs_[a-f0-9]{24}$/;

export function runeLength(value: string): number {
  return [...value].length;
}

function roleItem(value: any): UserRole | null {
  if (!value || typeof value.id !== 'string' || !ROLE_ID.test(value.id)) return null;
  if (typeof value.name !== 'string' || typeof value.prompt !== 'string') return null;
  return {
    id: value.id,
    name: value.name,
    prompt: value.prompt,
    createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
    updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : Date.now(),
  };
}

function roleState(value: any): RoleState {
  if (!value || !Array.isArray(value.roles)) throw new Error('角色接口未返回有效数据。');
  return {
    limit: Number.isSafeInteger(value.limit) && value.limit > 0 ? value.limit : DEFAULT_ROLE_STATE.limit,
    maxLength: Number.isSafeInteger(value.maxLength) && value.maxLength > 0 ? value.maxLength : DEFAULT_ROLE_STATE.maxLength,
    roles: value.roles.map(roleItem).filter((item: UserRole | null): item is UserRole => item !== null),
  };
}

async function jsonRequest(path: string, init: RequestInit = {}) {
  const response = await request(path, init, true);
  return response.json();
}

export async function loadRoles(): Promise<RoleState> {
  return roleState(await jsonRequest('roles'));
}

export async function createRole(name: string, prompt: string): Promise<UserRole> {
  const data = await jsonRequest('roles', { method: 'POST', body: JSON.stringify({ name, prompt }) });
  const item = roleItem(data?.role);
  if (!item) throw new Error('角色接口未返回有效数据。');
  return item;
}

export async function updateRole(id: string, name: string, prompt: string): Promise<UserRole> {
  const data = await jsonRequest(`roles/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ name, prompt }) });
  const item = roleItem(data?.role);
  if (!item) throw new Error('角色接口未返回有效数据。');
  return item;
}

export async function deleteRole(id: string): Promise<void> {
  await request(`roles/${encodeURIComponent(id)}`, { method: 'DELETE' }, true);
}
