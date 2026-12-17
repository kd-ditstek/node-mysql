-- Executed once when the MySQL container initialises an empty data directory.
-- Gives the application user its own isolated test database for `npm test`.
CREATE DATABASE IF NOT EXISTS `node_mysql_test` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON `node_mysql_test`.* TO 'app'@'%';
FLUSH PRIVILEGES;
