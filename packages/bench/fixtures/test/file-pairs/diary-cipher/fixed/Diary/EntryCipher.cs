using System.Security.Cryptography;
using System.Text;

namespace Diary;

/// <summary>Keeps entries unreadable for whoever gets hold of the database. The key is in a key vault.</summary>
public sealed class EntryCipher(byte[] key)
{
    private const int TagSize = 16;
    private const int NonceSize = 12;

    /// <summary>The nonce, the tag, and then the text.</summary>
    public byte[] Encrypt(string text)
    {
        var plain = Encoding.UTF8.GetBytes(text);
        var secret = new byte[plain.Length];
        var tag = new byte[TagSize];
        var nonce = RandomNumberGenerator.GetBytes(NonceSize);
        using var aes = new AesGcm(key, TagSize);
        aes.Encrypt(nonce, plain, secret, tag);
        return [.. nonce, .. tag, .. secret];
    }

    public string Decrypt(byte[] data)
    {
        var nonce = data.AsSpan(0, NonceSize);
        var tag = data.AsSpan(NonceSize, TagSize);
        var secret = data.AsSpan(NonceSize + TagSize);
        var plain = new byte[secret.Length];
        using var aes = new AesGcm(key, TagSize);
        aes.Decrypt(nonce, secret, tag, plain);
        return Encoding.UTF8.GetString(plain);
    }
}
