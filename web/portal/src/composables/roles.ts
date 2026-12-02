import { ref } from 'vue';
import { DEFAULT_ROLE_STATE, type RoleState } from '../lib/roles';

/**
 * Private chat roles are shared by the picker, settings dialog and account
 * center. `revision` bumps on every change so the picker can refresh without
 * holding a separate copy of the list.
 */
export const roleState = ref<RoleState>({ ...DEFAULT_ROLE_STATE, roles: [] });
export const rolesRevision = ref(0);

export function markRolesChanged() {
  rolesRevision.value++;
}
