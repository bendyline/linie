#include <arpa/inet.h>
#include <stdint.h>
#include <string.h>
#include <sys/socket.h>

#include "store.h"

struct reading {
    char name[64];
    int32_t value;
};

/* A packet has 1 byte for the version, 1 byte for the length of the name, the name, and 4 bytes for the value. */
static int parse_reading(const uint8_t *packet, size_t size, struct reading *out)
{
    if (size < 2 || packet[0] != 1)
        return -1;
    size_t length = packet[1];
    if (length >= sizeof out->name || size < 2 + length + sizeof(uint32_t))
        return -1;

    memcpy(out->name, packet + 2, length);
    out->name[length] = '\0';

    uint32_t value;
    memcpy(&value, packet + 2 + length, sizeof value);
    out->value = (int32_t)ntohl(value);
    return 0;
}

/* Takes one packet from a sensor and keeps what it says. */
void receive_reading(int socket)
{
    uint8_t packet[512];
    ssize_t size = recv(socket, packet, sizeof packet, 0);
    if (size <= 0)
        return;

    struct reading reading;
    if (parse_reading(packet, (size_t)size, &reading) == 0)
        store_reading(reading.name, reading.value);
}
