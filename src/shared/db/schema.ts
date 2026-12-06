// Every module's tables, gathered for Drizzle and drizzle-kit. Relative imports on purpose:
// drizzle-kit does not resolve the "@/" alias.
export * from '../../modules/auth/schema';
export * from '../../modules/audit/schema';
export * from '../rate-limit/schema';
export * from '../../modules/patients/schema';
export * from '../../modules/scheduling/schema';
export * from '../../modules/settings/schema';
export * from '../jobs/schema';
export * from '../../modules/notifications/schema';
export * from '../../modules/waitlist/schema';
export * from '../../modules/chatbot/schema';
export * from './mode-schema';
