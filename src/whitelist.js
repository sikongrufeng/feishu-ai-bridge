'use strict';

/**
 * Fail-closed access control:
 * - p2p chats require senderId in usersConfig.users
 * - group chats require chatId in usersConfig.chats
 * - write/admin role requires senderId in usersConfig.devs
 */
function isAllowed({ chatType, chatId, senderId }, usersConfig) {
  if (!usersConfig) return false;
  if (chatType === 'p2p') {
    return Array.isArray(usersConfig.users) && usersConfig.users.includes(senderId);
  }
  if (chatType === 'group') {
    return Array.isArray(usersConfig.chats) && usersConfig.chats.includes(chatId);
  }
  return false;
}

function getRole(senderId, usersConfig) {
  if (usersConfig && Array.isArray(usersConfig.devs) && usersConfig.devs.includes(senderId)) {
    return 'dev';
  }
  return 'viewer';
}

module.exports = { isAllowed, getRole };
