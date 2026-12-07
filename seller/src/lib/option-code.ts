/**
 * Generates an option/group code EXACTLY like the backend `toSlugCode`
 * (accents stripped, lowercase, non-alphanumerics -> '-', edge dashes trimmed).
 * Keeping both identical avoids mismatches such as "Doré" -> "dor-" (front) vs "dore" (back).
 */
export function toOptionCode(raw: string | undefined | null): string {
    return (raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') || 'option';
}
