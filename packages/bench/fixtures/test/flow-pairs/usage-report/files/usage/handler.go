package usage

import (
	"encoding/json"
	"log"
	"net/http"

	"example.com/meter/auth"
)

// Handler shows customers what they used this month. It belongs behind auth.Require.
type Handler struct{ Store Store }

func (h Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rows, err := h.Store.Month(r.Context(), auth.AccountOf(r.Context()).ID)
	if err != nil {
		log.Print(err)
		http.Error(w, "The numbers could not be read", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(rows)
}
