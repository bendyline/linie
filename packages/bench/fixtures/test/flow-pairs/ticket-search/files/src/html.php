<?php
declare(strict_types=1);

/** Plain text as HTML. */
function escape(string $text): string
{
    return htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** Marks the words that someone looked for. Takes HTML and returns HTML. */
function highlight(string $html, string $words): string
{
    if ($words === '') {
        return $html;
    }
    return preg_replace('/' . preg_quote($words, '/') . '/iu', '<mark>$0</mark>', $html) ?? $html;
}
