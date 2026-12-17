'use strict';

/**
 * Translates validated list query params into Sequelize options.
 * @param {{page:number, limit:number, sortBy?:string, sortOrder?:'asc'|'desc'}} query
 * @param {string[]} sortable whitelist of sortable attributes (prevents ORDER BY injection)
 * @param {string} defaultSort
 */
function toFindOptions(query, sortable, defaultSort = 'createdAt') {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const sortBy = sortable.includes(query.sortBy) ? query.sortBy : defaultSort;
  const sortOrder = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
  return {
    page,
    limit,
    findOptions: { limit, offset: (page - 1) * limit, order: [[sortBy, sortOrder]] },
  };
}

module.exports = { toFindOptions };
