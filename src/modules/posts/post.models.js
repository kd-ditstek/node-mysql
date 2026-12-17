'use strict';

module.exports = (sequelize, DataTypes) => {
  const Category = sequelize.define(
    'Category',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      title: { type: DataTypes.STRING(150), allowNull: false },
    },
    { tableName: 'categories' },
  );

  const Post = sequelize.define(
    'Post',
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      organizationId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      categoryId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      authorId: DataTypes.INTEGER.UNSIGNED,
      title: { type: DataTypes.STRING(200), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: false },
    },
    { tableName: 'posts' },
  );

  return { Category, Post };
};
