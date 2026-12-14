import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Idempotent migration to soft-delete and disable orphan ProductVariant rows
 * whose productId is NULL or points to a missing / soft-deleted Product.
 * Prevents "Product not found for variant!" failures in update-search-index.
 */
export class CleanupOrphanVariants1776300000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        const hasVariantTable = await queryRunner.hasTable("product_variant");
        const hasProductTable = await queryRunner.hasTable("product");
        if (!hasVariantTable || !hasProductTable) {
            return;
        }

        await queryRunner.query(`
            UPDATE "product_variant" AS pv
            SET
                "deletedAt" = COALESCE(pv."deletedAt", NOW()),
                "enabled" = false,
                "updatedAt" = NOW()
            WHERE (pv."deletedAt" IS NULL OR pv."enabled" = true)
              AND (
                  pv."productId" IS NULL
                  OR NOT EXISTS (
                      SELECT 1
                      FROM "product" AS p
                      WHERE p."id" = pv."productId"
                        AND p."deletedAt" IS NULL
                  )
              )
        `);
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // Data-cleanup migration: no destructive rollback.
    }
}
