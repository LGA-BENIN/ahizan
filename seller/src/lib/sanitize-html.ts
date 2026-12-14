/**
 * Lightweight HTML sanitizer for product descriptions rendered with dangerouslySetInnerHTML.
 * Works identically in SSR and browser environments without external dependencies.
 */
const DANGEROUS_BLOCK_TAGS =
    /<\s*(script|style|iframe|object|embed|applet|form|input|button|textarea|select|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;

const DANGEROUS_SELF_CLOSING_TAGS =
    /<\s*\/?\s*(script|style|iframe|object|embed|applet|form|input|button|textarea|select|meta|link|base|svg|math|noscript|template)\b[^>]*\/?>/gi;

const EVENT_HANDLER_ATTRS =
    /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

const SRCDOC_ATTR =
    /\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

const DANGEROUS_URI_ATTRS =
    /\s+(href|src|action|formaction|xlink:href|poster|background)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*'|(?:javascript|vbscript|data):[^\s>]+)/gi;

const DANGEROUS_STYLE_ATTR =
    /\s+style\s*=\s*(?:"[^"]*(?:expression\s*\(|javascript:|vbscript:|-moz-binding|url\s*\()[^"]*"|'[^']*(?:expression\s*\(|javascript:|vbscript:|-moz-binding|url\s*\()[^']*')/gi;

export function sanitizeHtml(html: string | null | undefined): string {
    if (!html) return '';

    let clean = html;
    // Repeat block-tag stripping to defeat nested tag tricks like <scr<script>ipt>...</script>
    let previous: string;
    do {
        previous = clean;
        clean = clean.replace(DANGEROUS_BLOCK_TAGS, '');
        clean = clean.replace(DANGEROUS_SELF_CLOSING_TAGS, '');
    } while (clean !== previous);

    clean = clean
        .replace(EVENT_HANDLER_ATTRS, '')
        .replace(SRCDOC_ATTR, '')
        .replace(DANGEROUS_URI_ATTRS, '')
        .replace(DANGEROUS_STYLE_ATTR, '');

    return clean;
}
