export {
  createUser,
  findActiveUserByEmail,
  findUserByEmailForAuth,
  findUserById,
  findUserByIdForAuth,
  markEmailVerified,
  setPasswordHash,
  type UserRecord,
  type UserWithPassword,
} from './service.js';
