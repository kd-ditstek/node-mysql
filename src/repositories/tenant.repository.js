'use strict';

const { Op } = require('sequelize');
const { NotFoundError, BadRequestError } = require('../utils/errors');
const { toFindOptions } = require('../utils/pagination');

/**
 * Base repository that enforces tenant isolation for organization-owned models.
 * Every read and write goes through `scope(tenantId)`, so a query can never forget the
 * organization filter. A null tenantId is only possible for super admins (platform scope).
 */
class TenantRepository {
  /**
   * @param {import('sequelize').ModelStatic<any>} model
   * @param {{ entityName: string, searchFields?: string[], sortable?: string[] }} options
   */
  constructor(model, { entityName, searchFields = [], sortable = ['createdAt'] }) {
    this.model = model;
    this.entityName = entityName;
    this.searchFields = searchFields;
    this.sortable = sortable;
  }

  scope(tenantId, where = {}) {
    return tenantId ? { ...where, organizationId: tenantId } : { ...where };
  }

  requireTenant(tenantId) {
    if (!tenantId) {
      throw new BadRequestError('An organization context is required (send X-Organization-Id)', {
        code: 'ORGANIZATION_REQUIRED',
      });
    }
    return tenantId;
  }

  async findById(tenantId, id, options = {}) {
    const record = await this.model.findOne({ ...options, where: this.scope(tenantId, { ...options.where, id }) });
    if (!record) throw new NotFoundError(this.entityName);
    return record;
  }

  searchWhere(search) {
    if (!search || !this.searchFields.length) return {};
    return {
      [Op.or]: this.searchFields.map((f) => ({ [f]: { [Op.like]: `%${search.replace(/[%_\\]/g, '\\$&')}%` } })),
    };
  }

  /**
   * Paginated, sorted, searchable list.
   * @returns {Promise<{rows: any[], total: number, page: number, limit: number}>}
   */
  async paginate(tenantId, query, { where = {}, ...options } = {}) {
    const { page, limit, findOptions } = toFindOptions(query, this.sortable);
    const { rows, count } = await this.model.findAndCountAll({
      ...findOptions,
      ...options,
      where: this.scope(tenantId, { ...where, ...this.searchWhere(query.search) }),
      distinct: true,
    });
    return { rows, total: count, page, limit };
  }
}

module.exports = { TenantRepository };
