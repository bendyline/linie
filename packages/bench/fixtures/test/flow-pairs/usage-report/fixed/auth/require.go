package auth

import (
	"context"
	"net/http"
	"strings"
)

type contextKey struct{}

// Require finds the account for the key in a request, and hands both on to next.
func Require(keys Keys, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		account, err := keys.Find(r.Context(), key)
		if err != nil {
			http.Error(w, "Your key could not be checked", http.StatusServiceUnavailable)
			return
		}
		if account.ID == 0 {
			http.Error(w, "Your key is not valid", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), contextKey{}, account)))
	})
}

// AccountOf returns the account that Require found.
func AccountOf(ctx context.Context) Account {
	return ctx.Value(contextKey{}).(Account)
}
