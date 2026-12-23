#include <limits.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "hex.h"

static int digit(char c)
{
    if (c >= '0' && c <= '9')
        return c - '0';
    if (c >= 'a' && c <= 'f')
        return c - 'a' + 10;
    if (c >= 'A' && c <= 'F')
        return c - 'A' + 10;
    return -1;
}

/* Turns text such as "0aFF" into bytes. Returns how many, or -1 if it is not hex or does not fit. */
int hex_to_bytes(const char *text, uint8_t *out, size_t capacity)
{
    size_t digits = strlen(text);
    size_t count = digits / 2;
    if (digits % 2 != 0 || count > capacity || count > INT_MAX)
        return -1;

    for (size_t i = 0; i < count; i++) {
        int high = digit(text[2 * i]);
        int low = digit(text[2 * i + 1]);
        if (high < 0 || low < 0)
            return -1;
        out[i] = (uint8_t)(high << 4 | low);
    }
    return (int)count;
}
