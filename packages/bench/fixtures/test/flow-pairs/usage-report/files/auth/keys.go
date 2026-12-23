package auth

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
)

// Account is a customer. The zero Account is nobody.
type Account struct {
	ID   int64
	Name string
}

// Keys finds out whose a key is. The database holds only hashes of the keys, which are long and random.
type Keys struct{ DB *sql.DB }

// Find returns the account that a key belongs to, or the zero Account if there is no such key.
func (k Keys) Find(ctx context.Context, key string) (Account, error) {
	hash := sha256.Sum256([]byte(key))
	var account Account
	err := k.DB.QueryRowContext(ctx,
		"SELECT a.id, a.name FROM accounts a JOIN keys k ON k.account_id = a.id WHERE k.hash = $1 AND NOT k.revoked",
		hash[:],
	).Scan(&account.ID, &account.Name)
	if errors.Is(err, sql.ErrNoRows) {
		return Account{}, nil
	}
	return account, err
}
