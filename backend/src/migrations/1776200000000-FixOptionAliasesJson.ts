import { MigrationInterface, QueryRunner } from "typeorm";

interface ColumnTarget {
    table: string;
    column: string;
}

const TARGET_COLUMNS: ColumnTarget[] = [
    { table: "product_option_group", column: "customFieldsAliases" },
    { table: "product_option", column: "customFieldsAliases" },
    { table: "product_option_group", column: "customFieldsAllowedvendorids" },
    { table: "product_option", column: "customFieldsAllowedvendorids" },
];

/**
 * Parse a corrupted simple-json string-array value (e.g. "[],option another")
 * into a deduplicated list of non-empty strings.
 */
function parseCorruptedList(raw: string): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const part of raw.split(",")) {
        const cleaned = part.trim();
        if (!cleaned || cleaned === "[]" || cleaned === "null") {
            continue;
        }
        if (!seen.has(cleaned)) {
            seen.add(cleaned);
            result.push(cleaned);
        }
    }
    return result;
}

/**
 * Repair any non-JSON values in a simple-json string-array column while leaving
 * valid JSON arrays and NULLs untouched (idempotent).
 */
async function repairJsonArrayColumn(queryRunner: QueryRunner, target: ColumnTarget): Promise<void> {
    const hasColumn = await queryRunner.hasColumn(target.table, target.column);
    if (!hasColumn) {
        return;
    }

    const rows: Array<{ id: number; val: string }> = await queryRunner.query(
        `SELECT id, "${target.column}" AS val FROM "${target.table}" WHERE "${target.column}" IS NOT NULL`,
    );

    for (const row of rows) {
        const trimmed = typeof row.val === "string" ? row.val.trim() : "";
        if (!trimmed || trimmed === "null") {
            await queryRunner.query(
                `UPDATE "${target.table}" SET "${target.column}" = NULL WHERE id = $1`,
                [row.id],
            );
            continue;
        }

        try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) {
                continue; // Already a valid JSON array; nothing to do.
            }
        } catch {
            // Fall through to repair non-JSON / comma-joined values.
        }

        const repaired = JSON.stringify(parseCorruptedList(trimmed));
        await queryRunner.query(
            `UPDATE "${target.table}" SET "${target.column}" = $1 WHERE id = $2`,
            [repaired, row.id],
        );
    }
}

/**
 * Idempotent migration to repair malformed simple-json values such as
 * "[],option another", "[],opt one", and "[],opt two" in option/group
 * customFields columns without losing the alias values.
 */
export class FixOptionAliasesJson1776200000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        for (const target of TARGET_COLUMNS) {
            await repairJsonArrayColumn(queryRunner, target);
        }
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // Data-repair migration: no destructive rollback.
    }
}
