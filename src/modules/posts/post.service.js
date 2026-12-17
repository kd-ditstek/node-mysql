'use strict';

const { Category, Post } = require('../../database/models');
const { TenantRepository } = require('../../repositories/tenant.repository');
const audit = require('../audit-logs/audit.service');
const { ConflictError, BadRequestError } = require('../../utils/errors');

/** The repository's original Post/Category CRUD, now tenant-scoped, validated and audited. */
const categories = new TenantRepository(Category, {
  entityName: 'Category',
  searchFields: ['title'],
  sortable: ['createdAt', 'title'],
});
const posts = new TenantRepository(Post, {
  entityName: 'Post',
  searchFields: ['title', 'description'],
  sortable: ['createdAt', 'title'],
});
const categoryInclude = { model: Category, as: 'category', attributes: ['id', 'title'] };

async function assertCategory(organizationId, categoryId) {
  const cat = await Category.findOne({ where: { id: categoryId, organizationId } });
  if (!cat)
    throw new BadRequestError('Category does not exist', {
      errors: [{ field: 'categoryId', message: 'Unknown category' }],
    });
}

module.exports = {
  listCategories: (tenantId, query) => categories.paginate(tenantId, query),
  async createCategory(tenantId, { title }) {
    const organizationId = categories.requireTenant(tenantId);
    const cat = await Category.create({ organizationId, title });
    await audit.record({
      action: audit.ACTIONS.CREATE,
      entity: 'category',
      entityId: cat.id,
      organizationId,
      metadata: { title },
    });
    return cat;
  },
  async updateCategory(tenantId, id, data) {
    const cat = await categories.findById(tenantId, id);
    await cat.update(data);
    await audit.record({
      action: audit.ACTIONS.UPDATE,
      entity: 'category',
      entityId: id,
      organizationId: cat.organizationId,
      metadata: data,
    });
    return cat;
  },
  async deleteCategory(tenantId, id) {
    const cat = await categories.findById(tenantId, id);
    if (await Post.count({ where: { categoryId: id } })) throw new ConflictError('Category still has posts');
    await cat.destroy();
    await audit.record({
      action: audit.ACTIONS.DELETE,
      entity: 'category',
      entityId: id,
      organizationId: cat.organizationId,
    });
  },

  listPosts(tenantId, query) {
    const where = query.categoryId ? { categoryId: query.categoryId } : {};
    return posts.paginate(tenantId, query, { where, include: [categoryInclude] });
  },
  getPost: (tenantId, id) => posts.findById(tenantId, id, { include: [categoryInclude] }),
  async createPost(user, tenantId, data) {
    const organizationId = posts.requireTenant(tenantId);
    await assertCategory(organizationId, data.categoryId);
    const post = await Post.create({ ...data, organizationId, authorId: user.id });
    await audit.record({
      action: audit.ACTIONS.CREATE,
      entity: 'post',
      entityId: post.id,
      organizationId,
      metadata: { title: data.title },
    });
    return posts.findById(organizationId, post.id, { include: [categoryInclude] });
  },
  async updatePost(tenantId, id, data) {
    const post = await posts.findById(tenantId, id);
    if (data.categoryId) await assertCategory(post.organizationId, data.categoryId);
    const before = post.get({ plain: true, clone: true });
    await post.update(data);
    await audit.record({
      action: audit.ACTIONS.UPDATE,
      entity: 'post',
      entityId: id,
      organizationId: post.organizationId,
      metadata: { changes: audit.diff(before, data) },
    });
    return posts.findById(tenantId, id, { include: [categoryInclude] });
  },
  async deletePost(tenantId, id) {
    const post = await posts.findById(tenantId, id);
    await post.destroy();
    await audit.record({
      action: audit.ACTIONS.DELETE,
      entity: 'post',
      entityId: id,
      organizationId: post.organizationId,
      metadata: { title: post.title },
    });
  },
};
