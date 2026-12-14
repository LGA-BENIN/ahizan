import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Idempotent migration to add `taxRegime` to `vendor` table
 * defaulting all existing vendors to `'PARTICULIER'` (0% tax, zero disruption).
 */
export class AddVendorTaxRegimeAndRates1776500000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        const hasVendorTable = await queryRunner.hasTable('vendor');
        if (!hasVendorTable) {
            return;
        }

        const hasTaxRegimeColumn = await queryRunner.hasColumn('vendor', 'taxRegime');
        if (!hasTaxRegimeColumn) {
            await queryRunner.query(`
                ALTER TABLE "vendor"
                ADD COLUMN IF NOT EXISTS "taxRegime" character varying NOT NULL DEFAULT 'PARTICULIER'
            `);
        }

        await queryRunner.query(`
            UPDATE "vendor"
            SET "taxRegime" = 'PARTICULIER'
            WHERE "taxRegime" IS NULL
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const hasVendorTable = await queryRunner.hasTable('vendor');
        if (!hasVendorTable) {
            return;
        }

        const hasTaxRegimeColumn = await queryRunner.hasColumn('vendor', 'taxRegime');
        if (hasTaxRegimeColumn) {
            await queryRunner.query(`
                ALTER TABLE "vendor"
                DROP COLUMN IF EXISTS "taxRegime"
            `);
        }
    }
}
