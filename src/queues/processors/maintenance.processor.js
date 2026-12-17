'use strict';

const { Op } = require('sequelize');
const { RefreshToken, UserToken } = require('../../database/models');

const DAY = 24 * 60 * 60 * 1000;

/** Scheduled housekeeping: purges expired/used credentials so the token tables stay small. */
module.exports = async function maintenanceProcessor(job) {
  if (job.name !== 'cleanup-tokens') return { skipped: job.name };
  const cutoff = new Date(Date.now() - 7 * DAY);
  const refresh = await RefreshToken.destroy({
    where: { [Op.or]: [{ expiresAt: { [Op.lt]: cutoff } }, { revokedAt: { [Op.lt]: cutoff } }] },
  });
  const single = await UserToken.destroy({
    where: { [Op.or]: [{ expiresAt: { [Op.lt]: cutoff } }, { usedAt: { [Op.lt]: cutoff } }] },
  });
  return { refreshTokensDeleted: refresh, userTokensDeleted: single };
};
