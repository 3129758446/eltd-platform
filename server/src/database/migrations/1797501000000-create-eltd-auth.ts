import { MigrationInterface, QueryRunner } from 'typeorm';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const options = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';

export class CreateEltdAuth1797501000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner) {
    await queryRunner.query(`
      CREATE TABLE users (
        id ${uuid} PRIMARY KEY,
        username VARCHAR(64) NOT NULL UNIQUE,
        password_hash VARCHAR(100) NOT NULL,
        display_name VARCHAR(120) NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
        authz_revision INT UNSIGNED NOT NULL DEFAULT 1,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ) ${options}
    `);
    await queryRunner.query(`
      CREATE TABLE roles (
        id ${uuid} PRIMARY KEY,
        code VARCHAR(64) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
        authz_revision INT UNSIGNED NOT NULL DEFAULT 1
      ) ${options}
    `);
    await queryRunner.query(`
      CREATE TABLE permissions (
        id ${uuid} PRIMARY KEY,
        code VARCHAR(64) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL
      ) ${options}
    `);
    await queryRunner.query(`
      CREATE TABLE user_roles (
        id ${uuid} PRIMARY KEY,
        user_id ${uuid} NOT NULL,
        role_id ${uuid} NOT NULL,
        UNIQUE KEY uq_user_role (user_id, role_id),
        KEY ix_user_role_reverse (role_id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (role_id) REFERENCES roles(id)
      ) ${options}
    `);
    await queryRunner.query(`
      CREATE TABLE role_permissions (
        role_id ${uuid} NOT NULL,
        permission_id ${uuid} NOT NULL,
        PRIMARY KEY (role_id, permission_id),
        KEY ix_permission_role (permission_id, role_id),
        FOREIGN KEY (role_id) REFERENCES roles(id),
        FOREIGN KEY (permission_id) REFERENCES permissions(id)
      ) ${options}
    `);
    await queryRunner.query(`
      CREATE TABLE refresh_tokens (
        id ${uuid} PRIMARY KEY,
        user_id ${uuid} NOT NULL,
        family_id ${uuid} NOT NULL,
        token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
        status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED')),
        issued_at DATETIME(3) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        revoked_at DATETIME(3) NULL,
        replaced_by_id ${uuid} NULL,
        CHECK (expires_at > issued_at),
        CHECK (status <> 'ROTATED' OR replaced_by_id IS NOT NULL),
        KEY ix_refresh_family_status (family_id, status),
        KEY ix_refresh_user_status (user_id, status),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (replaced_by_id) REFERENCES refresh_tokens(id)
      ) ${options}
    `);
  }

  async down(queryRunner: QueryRunner) {
    for (const table of ['refresh_tokens', 'role_permissions', 'user_roles', 'permissions', 'roles', 'users']) {
      await queryRunner.query(`DROP TABLE ${table}`);
    }
  }
}
