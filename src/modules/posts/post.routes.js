'use strict';

const { createRouter } = require('../../utils/router');
const { success, paginated } = require('../../utils/response');
const { z, id, idParams, listQuery } = require('../../validators/common');
const service = require('./post.service');

const posts = createRouter({ basePath: '/posts', tag: 'Posts' });
const categories = createRouter({ basePath: '/categories', tag: 'Posts' });

const title = z.string().trim().min(1).max(200);
const postBody = z.object({ title, description: z.string().trim().min(1).max(20_000), categoryId: id });
const nonEmpty = (schema) =>
  schema.partial().refine((v) => Object.keys(v).length > 0, 'At least one field is required');

categories.get(
  '/',
  { summary: 'List categories', permission: 'posts:read', query: listQuery(['createdAt', 'title']) },
  async (req, res) => {
    paginated(res, await service.listCategories(req.tenantId, req.validated.query), 'Categories fetched successfully');
  },
);
categories.post(
  '/',
  {
    summary: 'Create a category',
    permission: 'posts:manage',
    body: z.object({ title: z.string().trim().min(1).max(150) }),
    status: 201,
  },
  async (req, res) => {
    success(res, {
      statusCode: 201,
      message: 'Category created successfully',
      data: await service.createCategory(req.tenantId, req.validated.body),
    });
  },
);
categories.patch(
  '/:id',
  {
    summary: 'Rename a category',
    permission: 'posts:manage',
    params: idParams,
    body: z.object({ title: z.string().trim().min(1).max(150) }),
  },
  async (req, res) => {
    success(res, {
      message: 'Category updated successfully',
      data: await service.updateCategory(req.tenantId, req.validated.params.id, req.validated.body),
    });
  },
);
categories.delete(
  '/:id',
  { summary: 'Delete an empty category', permission: 'posts:manage', params: idParams },
  async (req, res) => {
    await service.deleteCategory(req.tenantId, req.validated.params.id);
    success(res, { message: 'Category deleted successfully' });
  },
);

posts.get(
  '/',
  {
    summary: 'List posts',
    permission: 'posts:read',
    query: listQuery(['createdAt', 'title'], { categoryId: id.optional() }),
  },
  async (req, res) => {
    paginated(res, await service.listPosts(req.tenantId, req.validated.query), 'Posts fetched successfully');
  },
);
posts.post(
  '/',
  { summary: 'Create a post', permission: 'posts:manage', body: postBody, status: 201 },
  async (req, res) => {
    success(res, {
      statusCode: 201,
      message: 'Post created successfully',
      data: await service.createPost(req.user, req.tenantId, req.validated.body),
    });
  },
);
posts.get('/:id', { summary: 'Get a post', permission: 'posts:read', params: idParams }, async (req, res) => {
  success(res, {
    message: 'Post fetched successfully',
    data: await service.getPost(req.tenantId, req.validated.params.id),
  });
});
posts.patch(
  '/:id',
  { summary: 'Update a post', permission: 'posts:manage', params: idParams, body: nonEmpty(postBody) },
  async (req, res) => {
    success(res, {
      message: 'Post updated successfully',
      data: await service.updatePost(req.tenantId, req.validated.params.id, req.validated.body),
    });
  },
);
posts.delete('/:id', { summary: 'Delete a post', permission: 'posts:manage', params: idParams }, async (req, res) => {
  await service.deletePost(req.tenantId, req.validated.params.id);
  success(res, { message: 'Post deleted successfully' });
});

module.exports = { posts, categories };
