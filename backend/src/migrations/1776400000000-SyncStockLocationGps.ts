import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Idempotent migration to backfill stock_location."customFieldsLatitude" and
 * stock_location."customFieldsLongitude" from matching vendor rows
 * (matched on stock_location.name = vendor.name || ' Stock').
 */
export class SyncStockLocationGps1776400000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        const hasStockLocation = await queryRunner.hasTable("stock_location");
        const hasVendor = await queryRunner.hasTable("vendor");
        if (!hasStockLocation || !hasVendor) {
            return;
        }

        const hasLatCol = await queryRunner.hasColumn("stock_location", "customFieldsLatitude");
        const hasLngCol = await queryRunner.hasColumn("stock_location", "customFieldsLongitude");
        if (!hasLatCol || !hasLngCol) {
            return;
        }

        await queryRunner.query(`
            UPDATE "stock_location" AS sl
            SET
                "customFieldsLatitude" = COALESCE(sl."customFieldsLatitude", v."latitude"),
                "customFieldsLongitude" = COALESCE(sl."customFieldsLongitude", v."longitude"),
                "updatedAt" = NOW()
            FROM "vendor" AS v
            WHERE sl."name" = v."name" || ' Stock'
              AND (
                  (sl."customFieldsLatitude" IS NULL AND v."latitude" IS NOT NULL)
                  OR (sl."customFieldsLongitude" IS NULL AND v."longitude" IS NOT NULL)
              )
        `);
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // Data-backfill migration: no destructive rollback.
    }
}
