package avatars

import (
	"net/http"
	"os"
	"path/filepath"
)

const folder = "/var/lib/forum/avatars"

// Serve sends the picture that /avatars?file= names. Anyone may see it. They are all PNG.
func Serve(w http.ResponseWriter, r *http.Request) {
	name := filepath.Clean(r.URL.Query().Get("file"))
	file, err := os.Open(filepath.Join(folder, name))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, "", info.ModTime(), file)
}
