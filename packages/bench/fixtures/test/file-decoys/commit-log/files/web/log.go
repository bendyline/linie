package web

import (
	"context"
	"net/http"
	"os/exec"
	"strconv"
	"time"
)

// Public repositories that anyone may read.
var repositories = map[string]string{
	"website": "/srv/git/website.git",
	"manual":  "/srv/git/manual.git",
}

// Log shows the last commits of a repository, for /log/{repository}?count=.
func Log(w http.ResponseWriter, r *http.Request) {
	folder, ok := repositories[r.PathValue("repository")]
	if !ok {
		http.NotFound(w, r)
		return
	}
	count, err := strconv.Atoi(r.URL.Query().Get("count"))
	if err != nil || count < 1 || count > 100 {
		count = 20
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	log, err := exec.CommandContext(ctx, "git", "--git-dir", folder, "log", "--oneline", "-n", strconv.Itoa(count)).Output()
	if err != nil {
		http.Error(w, "The log could not be read", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(log)
}
