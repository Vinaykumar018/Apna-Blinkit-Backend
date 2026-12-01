/**
 * Auth data access layer placeholder.
 * Replace stub methods with database queries once MongoDB or PostgreSQL is connected.
 */
async function findUserByPhone(phone) {
  return null;
}

async function createUser(payload) {
  return {
    id: null,
    ...payload,
  };
}

module.exports = { findUserByPhone, createUser };
