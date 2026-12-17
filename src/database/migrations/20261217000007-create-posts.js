'use strict';

/**
 * Categories & posts: the original CRUD feature of this repository, now tenant-scoped
 * and managed by migrations instead of `sequelize.sync({ force: true })`.
 */

const timestamps = (S) => ({
  created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
  updated_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
});

module.exports = {
  async up(qi, S) {
    await qi.createTable('categories', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      title: { type: S.STRING(150), allowNull: false },
      ...timestamps(S),
    });
    await qi.addIndex('categories', ['organization_id', 'title'], {
      unique: true,
      name: 'categories_org_title_unique',
    });

    await qi.createTable('posts', {
      id: { type: S.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organization_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      category_id: {
        type: S.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: 'categories', key: 'id' },
        onDelete: 'RESTRICT',
      },
      author_id: { type: S.INTEGER.UNSIGNED, allowNull: true },
      title: { type: S.STRING(200), allowNull: false },
      description: { type: S.TEXT, allowNull: false },
      ...timestamps(S),
    });
    await qi.addIndex('posts', ['organization_id', 'category_id']);
  },

  async down(qi) {
    await qi.dropTable('posts');
    await qi.dropTable('categories');
  },
};
