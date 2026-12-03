// Every module's tables, gathered for Drizzle and drizzle-kit. Relative imports on purpose:
// drizzle-kit does not resolve the "@/" alias.
export * from '../../modules/auth/schema';
export * from '../../modules/audit/schema';
export * from '../rate-limit/schema';
