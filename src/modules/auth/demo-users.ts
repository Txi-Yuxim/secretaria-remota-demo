import type { UserRole } from './schema';

/**
 * Fictitious panel users created by the demo seed. The passwords are public on purpose:
 * they only exist in DEMO_MODE, behind the "Entrar como médica/secretária" buttons.
 */
export const DEMO_USERS: Record<UserRole, { email: string; name: string; password: string }> = {
  owner: { email: 'medica@example.com', name: 'Dra. Marina Exemplo', password: 'demo-medica-2026' },
  staff: {
    email: 'secretaria@example.com',
    name: 'Júlio Exemplo',
    password: 'demo-secretaria-2026',
  },
};

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Médica',
  staff: 'Secretária',
};
