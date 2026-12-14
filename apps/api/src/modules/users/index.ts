export {
  createUser,
  findActiveUserByEmail,
  findUserByEmailForAuth,
  findUserById,
  findUserByIdForAuth,
  markEmailVerified,
  setDisplayName,
  setPasswordHash,
  setVerifiedEmail,
  type UserRecord,
  type UserWithPassword,
} from './service.js';
